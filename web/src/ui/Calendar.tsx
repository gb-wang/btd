/** Shared Geist Calendar presentation, retaining Propel's accessible day-picker behavior. */
import { Calendar as DayPicker, type CalendarProps } from '@makeplane/propel/components/calendar';

const locale = typeof navigator === 'undefined' ? 'en-US' : navigator.language;
const firstDay = (() => {
  try {
    const info = new Intl.Locale(locale) as unknown as { weekInfo?: { firstDay: number }; getWeekInfo?: () => { firstDay: number } };
    return ((info.getWeekInfo?.() ?? info.weekInfo)?.firstDay ?? 7) % 7;
  } catch { return 0; }
})();
const spoken = (date: Date) => date.toLocaleDateString(locale, { month: 'long', day: 'numeric', year: 'numeric' });

export function Calendar({ size = 'medium', ...props }: CalendarProps & { size?: 'small' | 'medium' }) {
  const selected = 'selected' in props ? props.selected : undefined;
  const from = selected instanceof Date ? selected : selected && !Array.isArray(selected) && 'from' in selected ? selected.from : undefined;
  const to = selected && !Array.isArray(selected) && !(selected instanceof Date) && 'to' in selected ? selected.to : undefined;
  const selection = from ? to ? `From ${spoken(from)} to ${spoken(to)}` : spoken(from) : '';
  return <div className="btd-geist-calendar" data-size={size}>
    <DayPicker defaultMonth={from} weekStartsOn={firstDay as 0} {...props} />
    <span className="sr-only" aria-live="polite">{selection}</span>
  </div>;
}
