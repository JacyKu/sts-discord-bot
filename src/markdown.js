// Build and item names are free-form user input. They are interpolated into
// bot messages as Discord markdown links (`[name](url)`), so unescaped input
// like `x](https://evil.example) [` would render an attacker-controlled
// masked link authored by the official bot. Escape the markdown / link
// metacharacters before embedding.
const MARKDOWN_CHARS = /[\\`*_~|<>[\]()]/g;

export function escapeMarkdown(text) {
    if (typeof text !== 'string') return '';
    return text
        .replace(/\r?\n/g, ' ')
        .replace(MARKDOWN_CHARS, (ch) => `\\${ch}`)
        .replace(/@/g, '@\u200b');
}
