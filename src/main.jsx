import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import { startFoodStation } from './food-start.js'
import './index.css'

startFoodStation(() => {
  ReactDOM.createRoot(document.getElementById('root')).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  )
})
