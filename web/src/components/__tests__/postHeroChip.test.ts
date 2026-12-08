import fs from 'node:fs'
import path from 'node:path'

// The author chip sits on a near-white pill over the photo. Its text must not
// follow --fam-text-title: under a dark theme scheme (e.g. Glass dark) that
// token is light, which made the name invisible on the pill.
describe('post hero author chip', () => {
  const css = fs.readFileSync(path.resolve(__dirname, '../PostCard.css'), 'utf8')
  const rule = /\.post-hero-chip \{([^}]*)\}/.exec(css)?.[1] ?? ''

  it('pairs a fixed light background with a fixed dark text colour', () => {
    expect(rule).toMatch(/background: rgba\(255, 255, 255, 0\.9\d*\)/)
    const color = /(?:^|\n)\s*color: ([^;]+);/.exec(rule)?.[1] ?? ''
    expect(color).toMatch(/^#[0-9a-f]{6}$/i)
  })
})
