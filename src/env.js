// Tiny .env loader (no dependencies): fills process.env from ../.env when the
// file exists. Never overrides variables already set by the environment.
import { existsSync, readFileSync } from 'node:fs';

const envFile = new URL('../.env', import.meta.url);

if (existsSync(envFile)) {
    for (const rawLine of readFileSync(envFile, 'utf8').split('\n')) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
        if (!m) continue;
        const key = m[1];
        let value = m[2].trim();
        if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
            value = value.slice(1, -1);
        }
        if (process.env[key] === undefined) process.env[key] = value;
    }
}
