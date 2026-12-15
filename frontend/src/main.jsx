import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App.jsx'
import './styles.css'
import './theme.css'
import './meet.css'
import './calendar.css'
import './doodles.css'
import './mobile.css'
import './chat.css'
import './trackers.css'

// Dark is the only theme. Drop the old appearance preference.
try { localStorage.removeItem('theme') } catch {}

ReactDOM.createRoot(document.getElementById('root')).render(
  <BrowserRouter><App /></BrowserRouter>
)
