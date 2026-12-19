# CornerDots Attribution & Adaptation Notice

`CornerDots.ts` is adapted from `https://github.com/sentacraft/corner-dots` (`src/corner-dots.ts`), licensed under the MIT License:

```text
MIT License

Copyright (c) 2026 SentaCraft

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

Local adaptations for Claudian Plus (Obsidian plugin environment):
1. Resolves owner/active `Document` and `Window` via `container.ownerDocument ?? getActiveDocument()` for popout-window and headless test compatibility.
2. Replaces static inline `.style.*` assignments with `.claudian-plus-corner-dots*` CSS classes styled in `src/style/components/corner-dots.css`.
3. Adds automatic rAF pausing when hidden (`visibilitychange`) or scrolled off-screen (`IntersectionObserver`), plus auto-destruction on DOM detachment.
4. Adds `renderStaticCornerDots()` for zero-rAF historical/completed thinking headers and `toolDotState.ts` for mapping tool calls to semantic animation states.
