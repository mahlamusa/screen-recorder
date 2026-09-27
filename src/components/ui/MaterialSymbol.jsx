import React from 'react'

export function MaterialSymbol({ icon, className = '' }) {
  return (
    <span className={`icon ${className}`} aria-hidden="true">
      {icon}
    </span>
  )
}
