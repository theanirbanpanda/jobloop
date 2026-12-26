/**
 * First-run setup for the hosted agent. Reads config/showcase.json and writes the profile
 * and resume into the data folder. Does nothing when a profile and resume already exist.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Settings } from '../shared/types.js';
import { RESUME_DIR, addResume, getActiveResume, getSettings, saveSettings } from '../server/db.js';
import { extractSkills } from '../server/skills.js';

interface ShowcaseConfig {
  settings: Settings;
  resume: { originalName: string; text: string };
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const configPath = path.join(root, 'config', 'showcase.json');
if (!fs.existsSync(configPath)) {
  console.log('No config/showcase.json found. Keeping the current profile.');
  process.exit(0);
}

const current = getSettings();
if (current.onboardingComplete && getActiveResume()) {
  console.log('Showcase profile and resume already exist. Nothing to seed.');
  process.exit(0);
}

const config = JSON.parse(fs.readFileSync(configPath, 'utf8')) as ShowcaseConfig;
const text = config.resume.text.trim();
if (!text) {
  console.error('config/showcase.json has no resume text.');
  process.exit(1);
}
const filename = 'showcase-resume.txt';
fs.mkdirSync(RESUME_DIR, { recursive: true });
fs.writeFileSync(path.join(RESUME_DIR, filename), text);
addResume({
  filename,
  originalName: config.resume.originalName || 'Resume.txt',
  mime: 'text/plain',
  size: Buffer.byteLength(text),
  text,
  skills: extractSkills(text),
});
saveSettings({ ...config.settings, onboardingComplete: true });
console.log('Showcase profile and resume saved from config/showcase.json.');
