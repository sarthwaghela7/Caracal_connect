import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App.jsx'
import './styles.css'
import './home.css'
import './theme.css'
import './mobile.css'
import { applyTheme, getPref } from './theme.js'

applyTheme(getPref())

ReactDOM.createRoot(document.getElementById('root')).render(
  <BrowserRouter><App /></BrowserRouter>
)
