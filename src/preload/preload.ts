import { contextBridge, ipcRenderer } from 'electron';
import type { ChatActivity, LibraryApi } from '../shared/library';
import type { DesktopApi, State } from '../shared/contracts';

const api: DesktopApi = {
  listPrompts: (scope) => ipcRenderer.invoke('agentix:list-prompts', scope),
  subscribePrompts: (listener) => {
    const receive = () => listener();
    ipcRenderer.on('agentix:prompts-changed', receive);
    return () => { ipcRenderer.removeListener('agentix:prompts-changed', receive); };
  },
  checkAuth: (provider) => ipcRenderer.invoke('agentix:auth-status', provider),
  startLogin: (provider) => ipcRenderer.invoke('agentix:auth-login', provider),
  cancelLogin: (provider) => ipcRenderer.invoke('agentix:auth-cancel', provider),
  read: () => ipcRenderer.invoke('agentix:read'),
  chooseDirectory: (purpose) => ipcRenderer.invoke('agentix:choose-directory', purpose),
  suggestTests: (id, repository) => ipcRenderer.invoke('agentix:suggest-tests', id, repository),
  subscribe: (listener) => {
    const receive = (_: Electron.IpcRendererEvent, state: State) => listener(state);
    ipcRenderer.on('agentix:state', receive);
    return () => { ipcRenderer.removeListener('agentix:state', receive); };
  },
  previewCard: (reference) => ipcRenderer.invoke('agentix:preview-card', reference),
  dispatch: (command) => ipcRenderer.invoke('agentix:dispatch', command),
};

contextBridge.exposeInMainWorld('agentix', api);

const library: LibraryApi = {
  read: () => ipcRenderer.invoke('library:read'),
  testTool: (tool, inputs, credential) => ipcRenderer.invoke('library:test-tool', tool, inputs, credential),
  update: (command) => ipcRenderer.invoke('library:update', command),
  configureNativeTools: (id, agentId, executor, allowed) => ipcRenderer.invoke('library:native-tools', id, agentId, executor, allowed),
  configureDebugMode: (id, agentId, enabled) => ipcRenderer.invoke('library:debug-mode', id, agentId, enabled),
  openDebugLogs: (id) => ipcRenderer.invoke('library:debug-logs', id),
  configureWorkspace: (id, agentId, action) => ipcRenderer.invoke('library:workspace', id, agentId, action),
  readChat: (id) => ipcRenderer.invoke('library:read-chat', id),
  removeMessage: (chatId, turnId, role) => ipcRenderer.invoke('library:remove-message', chatId, turnId, role),
  send: (chatId, agentId, text, executor) => ipcRenderer.invoke('library:send', chatId, agentId, text, executor),
  subscribeActivity: (listener) => {
    const receive = (_: Electron.IpcRendererEvent, event: ChatActivity) => listener(event);
    ipcRenderer.on('library:activity', receive);
    return () => { ipcRenderer.removeListener('library:activity', receive); };
  },
  cancel: (id) => ipcRenderer.invoke('library:cancel', id),
  previewArtifact: (chat, turn, key) => ipcRenderer.invoke('library:preview-artifact', chat, turn, key),
  revealArtifact: (chat, turn, key) => ipcRenderer.invoke('library:reveal-artifact', chat, turn, key),
};
contextBridge.exposeInMainWorld('agentixLibrary', library);
