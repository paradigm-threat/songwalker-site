/**
 * Fallback CleverScript shell (embeds / rare SSR paths).
 * Apex HTML is served by hooks/server/get.cs via tip repoPath.
 */
import React, { useEffect } from 'react'

function targetForPath(path) {
  if (path === '/' || path === '' || path === '/chat' || path === '/try' || path === '/w') {
    return '/index.html'
  }
  if (path === '/forest' || path === '/trees') return '/forest/index.html'
  if (path === '/extension') return '/extension/index.html'
  if (path === '/dev') return '/dev/index.html'
  return null
}

export default function Get() {
  useEffect(function () {
    try {
      if (typeof location === 'undefined') return
      var path = location.pathname
      if (path.length > 1 && path.charAt(path.length - 1) === '/') {
        path = path.slice(0, path.length - 1)
      }
      var target = targetForPath(path)
      if (target !== null && path !== target) {
        location.replace(target)
      }
    } catch (e) {}
  }, [])

  return (
    <main>
      <p>
        <a href="/index.html">Open site</a>
      </p>
    </main>
  )
}
