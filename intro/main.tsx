import { createRoot } from 'react-dom/client';

import Intro from './Intro';
import './intro.css';

// No StrictMode: the WebGL background and the camera preview own one-shot
// resources and never need double-mount probes.
const root = document.getElementById('root');
if (root) createRoot(root).render(<Intro />);
