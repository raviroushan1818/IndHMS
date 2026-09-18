import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { AuthProvider } from './auth/AuthContext';
import { NotifyProvider } from './components/notify/NotifyContext';
import { ThemeProvider } from './theme/ThemeContext';
import { DocumentTitle } from './components/brand/DocumentTitle';
import './styles/tokens.css';
import './styles/clinical.css';
import './styles/components.css';
import './pages/auth/auth.css';
import './layouts/shell.css';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <ThemeProvider>
        <AuthProvider>
          <NotifyProvider>
            <DocumentTitle />
            <App />
          </NotifyProvider>
        </AuthProvider>
      </ThemeProvider>
    </BrowserRouter>
  </React.StrictMode>
);
