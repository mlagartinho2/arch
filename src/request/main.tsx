import React from 'react';
import ReactDOM from 'react-dom/client';
import { RequestApp } from './RequestApp';
import '../styles.css';
import { applyTheme, loadTheme } from '../lib/theme';

applyTheme(loadTheme());

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <RequestApp />
  </React.StrictMode>,
);
