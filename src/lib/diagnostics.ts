// The text behind "Report a problem". Versions, the phone model, how many rows
// each table holds and recent error messages. No food, weight, chat or other
// personal data, and the person reads it before it goes anywhere.

import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Updates from 'expo-updates';
import type { Database } from '../db/database';
import { readErrors, recentErrorsInMemory, type ErrorEntry } from './errorLog';

export type AppInfo = { version: string; build: string; updateId: string };

export function getAppInfo(): AppInfo {
  const config = Constants.expoConfig;
  const build =
    Platform.OS === 'ios'
      ? (Constants.platform?.ios?.buildNumber ?? config?.ios?.buildNumber)
      : (Constants.platform?.android?.versionCode ?? config?.android?.versionCode);
  return {
    version: config?.version ?? 'unknown',
    build: build === undefined || build === null ? 'unknown' : String(build),
    updateId: Updates.updateId ?? 'none',
  };
}

function deviceLine(): string {
  // Never Constants.deviceName: that is often the owner's own name.
  const constants = Platform.constants as { Brand?: string; Model?: string } | undefined;
  const model = [constants?.Brand, constants?.Model].filter(Boolean).join(' ');
  return `${Platform.OS} ${Platform.Version}${model ? `, ${model}` : ''}`;
}

/** `name: count` for every table, or null when the database can't be read. */
export async function tableCounts(db: Database): Promise<string[]> {
  const tables = await db.getAllAsync<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
  );
  const lines: string[] = [];
  for (const { name } of tables) {
    const row = await db.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM ${name}`);
    lines.push(`${name}: ${row?.n ?? 0}`);
  }
  return lines;
}

export async function buildDiagnostics(db: Database | null, startupError?: string): Promise<string> {
  const info = getAppInfo();
  const lines = [
    'Joule problem report',
    `Version ${info.version} (build ${info.build})`,
    `Update ${info.updateId}`,
    `Device: ${deviceLine()}`,
  ];
  let errors: ErrorEntry[] = recentErrorsInMemory().slice(0, 20);
  if (startupError) lines.push(`Startup: ${startupError}`);

  if (db) {
    const version = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
    lines.push(`Data version: ${version?.user_version ?? 'unknown'}`, '', 'Rows:', ...(await tableCounts(db)));
    errors = await readErrors(db, 20);
  }

  lines.push('', 'Recent errors:');
  if (errors.length === 0) lines.push('none');
  for (const e of errors) lines.push(`${new Date(e.at).toISOString()} [${e.source}] ${e.message}`);
  return lines.join('\n');
}
