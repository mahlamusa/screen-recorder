import React from 'react'

export function MaterialSymbol({ icon, className = '' }) {
  return (
    <span className={`material-symbols-outlined ${className}`}>
      {icon}
    </span>
  )
}
