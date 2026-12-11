import { useEffect } from 'react';
import type { Slot } from './routes';

const tabs = [
  { page: 'dashboard', label: 'Home' }, { page: 'calendar', label: 'Calendar' },
  { page: 'items', label: 'Tasks' }, { page: 'screentime', label: 'Screen time' },
];

export function useNativeTabs(slot: Slot, timer: string | null, more: () => void) {
  useEffect(() => {
    const media = matchMedia('(max-width: 767px)');
    const handler = () => (window as Window & { webkit?: { messageHandlers?: {
      btdTabs?: { postMessage(state: object): void }
    } } }).webkit?.messageHandlers?.btdTabs;
    const selected = { home: 'dashboard', calendar: 'calendar', tasks: 'items', screen: 'screentime', mail: 'more', settings: 'more', goals: 'more' }[slot];
    const update = () => {
      if (!handler()) return;
      document.documentElement.toggleAttribute('data-native-tabs', media.matches);
      handler()?.postMessage({ visible: media.matches, tabs, selected, timer });
    };
    update();
    media.addEventListener('change', update);
    window.addEventListener('btd:native-tabs', update);
    window.addEventListener('btd:more', more);
    return () => {
      media.removeEventListener('change', update);
      window.removeEventListener('btd:native-tabs', update);
      window.removeEventListener('btd:more', more);
      document.documentElement.removeAttribute('data-native-tabs');
      handler()?.postMessage({ visible: false });
    };
  }, [slot, timer, more]);
}
