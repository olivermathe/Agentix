export function azureReferences(question: string): string[] {
  const links = question.match(/https:\/\/dev\.azure\.com\/[^\s?#]+\/_workitems\/edit\/\d+/gi) ?? [];
  const ids = [...question.matchAll(/(?:#|\b(?:card|tarefa|work item)\s+#?)([1-9]\d{0,9})\b/gi)].map((match) => match[1]);
  const bare = /^\s*([1-9]\d{0,9})(?:\s|$)/.exec(question)?.[1];
  return [...new Set([...links, ...ids, ...(bare ? [bare] : [])])].slice(0, 3);
}
