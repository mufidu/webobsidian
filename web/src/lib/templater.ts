import { api } from './api';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function getOrdinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

function formatIso(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function getHistoricalDate(currentIso: string, years = 0, months = 0): string {
  const [yStr, mStr, dStr] = currentIso.split('-');
  let year = parseInt(yStr, 10) - years;
  let month = parseInt(mStr, 10) - months;
  const day = dStr;

  while (month < 1) {
    year--;
    month += 12;
  }

  return `${year}-${pad2(month)}-${day}`;
}

async function getHistoricalLink(
  historicalIso: string,
  dailyFolder: string,
  label: string,
): Promise<string> {
  const filePath = `${dailyFolder}/${historicalIso}.md`;
  try {
    const res = await api.read(filePath);
    const content = typeof res === 'string' ? res : res.content;
    const body = content.replace(/^---[\s\S]*?---\r?\n?/, '');
    const m = body.match(/^#\s+(.+?)(?:\r?\n|$)/m);
    const title = m ? ` - ${m[1].trim()}` : '';
    return `> [${label}${title}](${historicalIso}.md)  \n`;
  } catch {
    return '';
  }
}

async function buildOnThisDay(currentIso: string, dailyFolder: string): Promise<string> {
  let text = '\n> [!abstract]+ On This Day\n> \n';
  let foundAny = false;

  // 6 months ago
  const sixMonthsIso = getHistoricalDate(currentIso, 0, 6);
  const sixMonthsLink = await getHistoricalLink(sixMonthsIso, dailyFolder, '6 months ago today');
  if (sixMonthsLink) {
    text += sixMonthsLink;
    foundAny = true;
  }

  // Years ago (1 to 10 years)
  for (let y = 1; y <= 10; y++) {
    const histIso = getHistoricalDate(currentIso, y, 0);
    const label = `${y} year${y === 1 ? '' : 's'} ago today`;
    const link = await getHistoricalLink(histIso, dailyFolder, label);
    if (link) {
      text += link;
      foundAny = true;
    }
  }

  return foundAny ? text : '';
}

export async function renderDailyNoteContent(
  targetIso: string,
  dailyFolder = 'Life Progress/daily',
): Promise<string> {
  // 1. Resolve template path from .obsidian/daily-notes.json
  let templatePath = 'System/Templates/yyyy-mm-dd.md';
  try {
    const configRes = await api.read('.obsidian/daily-notes.json');
    const configStr = typeof configRes === 'string' ? configRes : configRes?.content;
    if (configStr) {
      const cfg = JSON.parse(configStr);
      if (cfg?.template) {
        templatePath = cfg.template.endsWith('.md') ? cfg.template : `${cfg.template}.md`;
      }
    }
  } catch {}

  // 2. Fetch template content
  let rawTemplate = '';
  try {
    const tplRes = await api.read(templatePath);
    rawTemplate = typeof tplRes === 'string' ? tplRes : tplRes?.content ?? '';
  } catch {
    return `# ${targetIso}\n\n`;
  }

  if (!rawTemplate) return `# ${targetIso}\n\n`;

  // 3. Date calculations
  const [targetYear, targetMonth, targetDay] = targetIso.split('-').map(Number);
  const targetDateObj = new Date(targetYear, targetMonth - 1, targetDay);

  const yesterdayObj = new Date(targetYear, targetMonth - 1, targetDay - 1);
  const tomorrowObj = new Date(targetYear, targetMonth - 1, targetDay + 1);
  const yesterdayIso = formatIso(yesterdayObj);
  const tomorrowIso = formatIso(tomorrowObj);

  const now = new Date();
  const createdStr = `${DAYS[now.getDay()]} ${getOrdinal(now.getDate())} ${MONTHS[now.getMonth()]} ${now.getFullYear()}, ${pad2(now.getHours())}:${pad2(now.getMinutes())}`;

  // 4. Resolve On This Day section
  const onThisDayBlock = await buildOnThisDay(targetIso, dailyFolder);

  // 5. Replace Templater tags
  let rendered = rawTemplate
    // Created timestamp
    .replace(/<%\s*tp\.date\.now\([^)]*HH:mm[^)]*\)\s*%>/gi, createdStr)
    // Yesterday / Tomorrow relative date
    .replace(/<%\s*tp\.date\.now\(\s*["']YYYY-MM-DD["']\s*,\s*-1\s*,\s*[^)]*\)\s*%>/gi, yesterdayIso)
    .replace(/<%\s*tp\.date\.now\(\s*["']YYYY-MM-DD["']\s*,\s*1\s*,\s*[^)]*\)\s*%>/gi, tomorrowIso)
    // Generic fallback for any other tp.date.now offset
    .replace(/<%\s*tp\.date\.now\(\s*["']YYYY-MM-DD["']\s*,\s*(-?\d+)\s*,\s*[^)]*\)\s*%>/gi, (_, offset) => {
      const off = parseInt(offset, 10);
      const d = new Date(targetYear, targetMonth - 1, targetDay + off);
      return formatIso(d);
    })
    // File title
    .replace(/<%\s*tp\.file\.title\s*%>/gi, targetIso)
    // On this day user script
    .replace(/<%\s*tp\.user\.onthisday\(tp\)\s*%>/gi, onThisDayBlock)
    // Cursor position placeholder
    .replace(/<%\s*tp\.file\.cursor\(\)\s*%>/gi, '')
    // Clean up any remaining unhandled templater tags
    .replace(/<%.*?%>/g, '');

  return rendered;
}
