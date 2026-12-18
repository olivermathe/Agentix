import { useEffect, useState } from 'react';
import { File, FolderOpen } from 'lucide-react';
import type { ChatArtifact } from '../shared/library';

function Attachment({ chatId, turnId, artifact }: { chatId: string; turnId: string; artifact: ChatArtifact }) {
  const [preview, setPreview] = useState<string>();
  const [error, setError] = useState('');
  const { key, image, name, workspaceName, workspaceError } = artifact;

  useEffect(() => {
    if (!image) return;
    let live = true;
    window.agentixLibrary.previewArtifact(chatId, turnId, key).then((data) => {
      if (live) setPreview(data);
    }).catch(() => { if (live) setError('Não foi possível exibir a prévia.'); });
    return () => { live = false; };
  }, [chatId, turnId, key, image]);

  return <article className="chat-attachment">
    {preview && <img src={preview} alt={name}/>}
    <div className="attachment-caption">
      <File size={16}/>
      <div><strong>{name}</strong>{workspaceName && <p>Na pasta de trabalho · {workspaceName}</p>}</div>
      <button type="button" className="secondary" aria-label={'Mostrar ' + name + ' na pasta'}
        onClick={() => void window.agentixLibrary.revealArtifact(chatId, turnId, key)
          .catch(() => setError('Não foi possível localizar o arquivo.'))}><FolderOpen size={15}/> Mostrar na pasta</button>
    </div>
    {(error || workspaceError) && <p role="status">{error || workspaceError}</p>}
  </article>;
}

export function ChatAttachments({ chatId, turnId, artifacts }: { chatId: string; turnId: string; artifacts: ChatArtifact[] }) {
  return <section className="chat-attachments" aria-label="Arquivos gerados">
    {artifacts.map((artifact) => <Attachment key={artifact.key} chatId={chatId} turnId={turnId} artifact={artifact}/>)}
  </section>;
}
