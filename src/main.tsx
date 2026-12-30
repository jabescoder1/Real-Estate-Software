import '@fontsource-variable/archivo/wdth.css';
import 'maplibre-gl/dist/maplibre-gl.css';
import './styles/app.css';
import { createRoot } from 'react-dom/client';
import { Root } from './ui/Root';

createRoot(document.getElementById('root')!).render(<Root />);
