import { useEffect, useState } from 'react';
import { Home } from '../home/Home';
import { App } from './App';

const inPlanner = () => location.hash.startsWith('#planner');

/** The homepage, or the planner at #planner. The browser's back button moves between them. */
export function Root() {
  const [planner, setPlanner] = useState(inPlanner);
  useEffect(() => {
    const read = () => setPlanner(inPlanner());
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);
  useEffect(() => { window.scrollTo(0, 0); }, [planner]);
  return planner ? <App onHome={() => { location.hash = ''; }} /> : <Home onStart={() => { location.hash = 'planner'; }} />;
}
