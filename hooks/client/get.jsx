/**
 * Static Vite site on Relay park: / serves index.html via client redirect;
 * built assets and *.html are served as raw tip files.
 */
import React from 'react'

export default function Get() {
  React.useEffect(function () {
    try {
      if (typeof location !== 'undefined' && location.pathname === '/') {
        location.replace('/index.html')
      }
    } catch (e) {}
  }, [])
  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: '2rem' }}>
      <p>
        <a href="/index.html">Open site</a>
      </p>
    </main>
  )
}
