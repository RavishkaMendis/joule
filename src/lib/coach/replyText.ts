// ═══════════════════════════════════════════════════════════════════════
// coach/replyText — the coach's reply is "plain text with simple markdown
// bullets". React Native's <Text> renders markdown literally, so a reply
// like "**Protein** is fine" would show its asterisks. This flattens the
// handful of constructs the prompt allows into readable plain text.
// ═══════════════════════════════════════════════════════════════════════

export function formatReplyText(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) =>
      line
        .replace(/^\s{0,3}#{1,6}\s+/, '')
        .replace(/^(\s*)[-*+]\s+/, '$1• ')
        .replace(/\*\*(.+?)\*\*/g, '$1')
        .replace(/__(.+?)__/g, '$1')
        .replace(/`([^`]+)`/g, '$1')
    )
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
