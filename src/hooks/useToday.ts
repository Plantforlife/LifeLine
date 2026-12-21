import { useEffect, useState } from 'react';
import { todayKey } from '../lib/dates';

/** 今天的日期；过了零点自动变 */
export function useToday(): string {
  const [today, setToday] = useState(todayKey());
  useEffect(() => {
    const timer = setInterval(() => {
      const k = todayKey();
      setToday((prev) => (prev === k ? prev : k));
    }, 30_000);
    return () => clearInterval(timer);
  }, []);
  return today;
}
