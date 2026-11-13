import { createContext } from 'react';
import type { TimerStore } from './store';
/** The one timer for the page, so any work item can start it. */
export const TimerContext = createContext<TimerStore | null>(null);
