import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App.jsx'
import './theme.js'
import './tokens.css'
import './app.css'
import './calendar.css'
import './doodles.css'
import './mobile.css'
import './chat.css'
import './trackers.css'

ReactDOM.createRoot(document.getElementById('root')).render(
  <BrowserRouter><App /></BrowserRouter>
)
