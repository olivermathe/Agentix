import { type OAuthClientProvider, type OAuthDiscoveryState, UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import { shell } from 'electron';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { azureMcpOrigin, mcpOAuthRedirect, type McpOAuthOptions } from '../shared/tools';

export interface OAuthSession {
  client?: OAuthClientInformationMixed;
  tokens?: OAuthTokens;
}

export function mcpOAuth(endpoint: URL, options: McpOAuthOptions, saved: OAuthSession, signal: AbortSignal, interactive: boolean) {
  const redirect = new URL(mcpOAuthRedirect);
  const state = randomBytes(32).toString('base64url');
  const azure = endpoint.origin === azureMcpOrigin;
  let session = saved;
  let discovery: OAuthDiscoveryState | undefined;
  let verifier: string | undefined;
  let callback: Promise<string> | undefined;
  let stop: (() => void) | undefined;
  const sensitive = new Set<string>();

  function remember(value: OAuthSession) {
    for (const secret of [value.client?.client_secret, value.tokens?.access_token, value.tokens?.refresh_token]) {
      if (secret) sensitive.add(secret);
    }
  }
  remember(session);

  const provider: OAuthClientProvider = {
    redirectUrl: redirect,
    clientMetadata: {
      client_name: 'Agentix',
      redirect_uris: [redirect.href],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    },
    state: () => state,
    clientInformation: () => session.client ?? (options.clientId ? { client_id: options.clientId } : undefined),
    saveClientInformation: (client) => { session = { ...session, client }; remember(session); },
    tokens: () => session.tokens,
    saveTokens: (tokens) => {
      if (!tokens.refresh_token && session.tokens?.issuer === tokens.issuer) {
        tokens = { ...tokens, refresh_token: session.tokens?.refresh_token };
      }
      session = { ...session, tokens };
      remember(session);
    },
    saveDiscoveryState: (value) => { discovery = value; },
    discoveryState: () => discovery,
    saveCodeVerifier: (value) => { verifier = value; sensitive.add(value); },
    codeVerifier: () => {
      if (!verifier) throw new Error('A verificação PKCE do login não está disponível.');
      return verifier;
    },
    // Entra v2 uses the API scope for audience selection.
    validateResourceURL: azure ? async (_server, advertised) => {
      if (advertised && new URL(advertised).href !== endpoint.href) {
        throw new Error('O recurso OAuth informado pelo Azure DevOps não corresponde à organização.');
      }
      return undefined;
    } : undefined,
    redirectToAuthorization: async (url) => {
      if (!interactive) throw new Error('O MCP precisa de login. Abra a conexão em Ferramentas e selecione Entrar novamente.');
      if (url.protocol !== 'https:' || url.username || url.password || (azure && url.hostname !== 'login.microsoftonline.com')) {
        throw new Error('O servidor anunciou um endereço de login incompatível.');
      }
      if (azure) {
        const scopes = new Set((url.searchParams.get('scope') ?? 'https://mcp.dev.azure.com/.default').split(/\s+/));
        scopes.add('offline_access');
        url.searchParams.set('scope', [...scopes].join(' '));
      }
      if (callback) throw new Error('O servidor MCP solicitou outro login. Confira o Client ID e as permissões.');
      signal.throwIfAborted();

      const server = createServer();
      stop = () => {
        server.close();
        server.closeAllConnections();
      };
      callback = new Promise<string>((resolve, reject) => {
        let completed = false;
        server.on('request', (request, response) => {
          const address = new URL(redirect.origin + (request.url?.startsWith('/') ? request.url : '/'));
          const matches = !completed && request.method === 'GET' && address.pathname === redirect.pathname &&
            address.searchParams.get('state') === state;
          const code = address.searchParams.get('code');
          const error = address.searchParams.get('error');
          response.writeHead(matches && code && !error ? 200 : 400, {
            'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store',
            'Referrer-Policy': 'no-referrer', Connection: 'close',
          });
          if (!matches) {
            response.end('Retorno OAuth inválido.');
            return;
          }
          completed = true;
          if (code && !error) {
            sensitive.add(code);
            response.end('Login recebido. Volte ao Agentix para concluir a conexão.');
            resolve(code);
          } else {
            response.end('Login interrompido. Volte ao Agentix.');
            reject(new Error('O login OAuth foi recusado ou cancelado no navegador.'));
          }
        });
        server.once('error', reject);
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
      void callback.catch(() => undefined);
      await new Promise<void>((resolve, reject) => {
        server.once('error', (error: NodeJS.ErrnoException) => {
          reject(error.code === 'EADDRINUSE' ? new Error('A porta local do login OAuth está em uso. Aguarde o outro login e tente novamente.') : error);
        });
        server.listen(Number(redirect.port), '127.0.0.1', resolve);
      });
      signal.throwIfAborted();
      await shell.openExternal(url.href);
    },
  };
  return {
    provider,
    session: () => session,
    callbackFor: (error: unknown) => error instanceof UnauthorizedError ? callback : undefined,
    stop: () => stop?.(),
    redact: (value: string) => {
      for (const secret of sensitive) value = value.split(secret).join('[credencial ocultada]');
      return value;
    },
  };
}
