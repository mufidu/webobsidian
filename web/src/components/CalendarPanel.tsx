import { useMemo, useState } from 'react';
import { useStore } from '../lib/store';
import { api, type TreeNode } from '../lib/api';
import { renderDailyNoteContent } from '../lib/templater';
import Icon from './Icon';

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

function getIsoWeek(d: Date): number {
  const target = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNr = target.getUTCDay() || 7;
  target.setUTCDate(target.getUTCDate() + 4 - dayNr);
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  return Math.ceil((((target.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
}

function formatIso(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export default function CalendarPanel() {
  const tree = useStore((s) => s.tree);
  const openFile = useStore((s) => s.openFile);
  const createNote = useStore((s) => s.createNote);
  const activePath = useStore((s) => s.activePath);
  const notify = useStore((s) => s.notify);

  const today = useMemo(() => new Date(), []);
  const todayIso = useMemo(() => formatIso(today), [today]);

  const [currentYear, setCurrentYear] = useState(today.getFullYear());
  const [currentMonth, setCurrentMonth] = useState(today.getMonth());

  // Index all existing daily notes from vault tree (2,000+ files cached)
  const dailyNotesMap = useMemo(() => {
    const map = new Map<string, string>(); // ISO date -> path
    if (!tree) return map;
    const walk = (n: TreeNode) => {
      if (n.type === 'file') {
        const m = n.name.match(/^(\d{4}-\d{2}-\d{2})\.md$/i);
        if (m) map.set(m[1], n.path);
      }
      n.children?.forEach(walk);
    };
    walk(tree);
    return map;
  }, [tree]);

  // Determine active note ISO date (if currently viewing a daily note)
  const activeIso = useMemo(() => {
    if (!activePath) return null;
    const m = activePath.match(/(\d{4}-\d{2}-\d{2})\.md$/i);
    return m ? m[1] : null;
  }, [activePath]);

  const prevMonth = () => {
    if (currentMonth === 0) {
      setCurrentMonth(11);
      setCurrentYear((y) => y - 1);
    } else {
      setCurrentMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (currentMonth === 11) {
      setCurrentMonth(0);
      setCurrentYear((y) => y + 1);
    } else {
      setCurrentMonth((m) => m + 1);
    }
  };

  const jumpToday = () => {
    setCurrentYear(today.getFullYear());
    setCurrentMonth(today.getMonth());
  };

  // Generate 6 weeks grid for current month
  const calendarWeeks = useMemo(() => {
    const firstDay = new Date(currentYear, currentMonth, 1);
    // Convert Sunday=0 to Monday=0
    let startOffset = firstDay.getDay() - 1;
    if (startOffset < 0) startOffset = 6;

    const startDate = new Date(currentYear, currentMonth, 1 - startOffset);
    const weeks: {
      weekNum: number;
      days: {
        date: Date;
        iso: string;
        dayNum: number;
        isCurrentMonth: boolean;
        isToday: boolean;
        hasNote: boolean;
        notePath?: string;
      }[];
    }[] = [];

    let cur = new Date(startDate);
    for (let w = 0; w < 6; w++) {
      const days = [];
      const weekNum = getIsoWeek(cur);
      for (let d = 0; d < 7; d++) {
        const iso = formatIso(cur);
        const isCurrentMonth = cur.getMonth() === currentMonth;
        const isToday = iso === todayIso;
        const notePath = dailyNotesMap.get(iso);
        days.push({
          date: new Date(cur),
          iso,
          dayNum: cur.getDate(),
          isCurrentMonth,
          isToday,
          hasNote: Boolean(notePath),
          notePath,
        });
        cur.setDate(cur.getDate() + 1);
      }
      weeks.push({ weekNum, days });
      // If next week is completely outside current month and we have at least 4 weeks, stop
      if (cur.getMonth() !== currentMonth && w >= 3 && cur.getDate() > 7) break;
    }
    return weeks;
  }, [currentYear, currentMonth, todayIso, dailyNotesMap]);

  const onSelectDate = async (iso: string, existingPath?: string) => {
    if (existingPath) {
      await openFile(existingPath);
      return;
    }

    // Daily note does not exist yet -> create in daily notes directory
    let dailyFolder = 'Life Progress/daily';
    try {
      const s = await api.getSettings();
      if (s?.daily?.folder) dailyFolder = s.daily.folder.replace(/^[\/\\]+|[\/\\]+$/g, '');
    } catch {}

    const newPath = `${dailyFolder}/${iso}.md`;
    notify(`Generating daily note for ${iso}...`);
    const noteContent = await renderDailyNoteContent(iso, dailyFolder);
    await createNote(newPath, noteContent);
    notify(`Created daily note for ${iso}`);
  };

  return (
    <div className="calendar-panel">
      <div className="nav-header calendar-header">
        <span className="nav-title">Calendar</span>
        <button className="tool-btn" onClick={jumpToday} title="Jump to today" style={{ marginLeft: 'auto', fontSize: 11, padding: '2px 6px' }}>
          Today
        </button>
      </div>

      <div className="calendar-container">
        {/* Month Navigation */}
        <div className="calendar-nav-bar">
          <button className="tool-btn calendar-nav-btn" onClick={prevMonth} title="Previous month">
            <Icon name="arrow-left" size={14} />
          </button>
          <div className="calendar-month-label" onClick={jumpToday} title="Click to jump to today">
            {MONTH_NAMES[currentMonth]} {currentYear}
          </div>
          <button className="tool-btn calendar-nav-btn" onClick={nextMonth} title="Next month">
            <Icon name="arrow-right" size={14} />
          </button>
        </div>

        {/* Calendar Table */}
        <table className="calendar-table">
          <thead>
            <tr>
              <th className="calendar-th week-th" title="Week number">W</th>
              {WEEKDAYS.map((wd) => (
                <th key={wd} className="calendar-th">{wd}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {calendarWeeks.map((week) => (
              <tr key={week.weekNum} className="calendar-week-row">
                <td className="calendar-week-num">{week.weekNum}</td>
                {week.days.map((day) => {
                  const isSelected = day.iso === activeIso;
                  const classes = [
                    'calendar-day',
                    day.isCurrentMonth ? 'in-month' : 'out-month',
                    day.isToday ? 'is-today' : '',
                    isSelected ? 'is-selected' : '',
                    day.hasNote ? 'has-note' : '',
                  ].filter(Boolean).join(' ');

                  return (
                    <td
                      key={day.iso}
                      className={classes}
                      onClick={() => onSelectDate(day.iso, day.notePath)}
                      title={day.hasNote ? `Open daily note (${day.iso})` : `Create daily note (${day.iso})`}
                    >
                      <span className="day-number">{day.dayNum}</span>
                      <span className="day-dot" />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
