import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';

const simulation = new URLSearchParams(window.location.search).get("simulation") === "1";
void (simulation ? import("./pages/PortfolioSimulationPage") : import("./App")).then(({default: View}) => {
  createRoot(document.getElementById("root")!).render(<StrictMode><View /></StrictMode>);
});
