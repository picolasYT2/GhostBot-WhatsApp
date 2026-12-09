export function getCommandPrefix(body, configuredPrefix) {
  if (/^#s\+a(?:\s|$)/i.test(body)) return '#';
  return [configuredPrefix || '!', '!', '.']
    .filter(prefix => body.startsWith(prefix))
    .sort((first, second) => second.length - first.length)[0];
}
