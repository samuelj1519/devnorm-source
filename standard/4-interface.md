# 4. Interface design

Start with a real user task. Observe how people find the entry point, make consequential choices, check results and recover. Apply these principles to web, mobile, desktop, terminal and internal tools.

## 4.1 Design requirements

- **Navigation.** Make the main action, current location and affected object clear. Keep state consistent across devices. Reduce typing on frequent paths with sensible defaults.
- **Hierarchy and state.** Order content by importance. Cover empty, loading, partially complete, error and offline states. Preserve input on failure and offer a specific recovery action without blaming the user.
- **Input and risk.** Prefer immediate undo for low-risk reversible actions. Before destructive or irreversible actions, external sends or charges, show the object, scope and consequences and obtain explicit confirmation. Explain permissions at the point of need and allow deferral.
- **Accessibility.** Target **WCAG 2.2 AA** on the web. Test native interfaces with platform assistive technology. Support complete keyboard navigation, visible unobscured focus, semantic names and roles, font scaling, narrow reflow, reduced motion and reduced transparency.
- **AI and automation.** Identify generated content, limits and uncertainty. Let users reject suggestions without damaging originals. For high-impact or irreversible automation, show a verifiable plan and obtain authorization before execution. Reconfirm changed critical conditions. Retain a non-AI path for high-risk tasks. Share domain validation across APIs, scripts and UI.

## 4.2 Acceptance checklist

Test each affected path through the delivered interface. Prefer a single runtime command an agent can run to detect uncaught exceptions, console errors, horizontal overflow and accessibility failures, with diagnostics or screenshots. Supplement it with observed use. Record unrun items as `not_run`. Removing or relaxing a requirement needs decision maker approval and a recorded replacement check.

| Check | Required observation |
| --- | --- |
| **4.2.1 First use** | Give a representative user only the goal. Observe whether they understand available tasks, choose the right first step and find the main action. Record mistakes and requests for help. |
| **4.2.2 Empty state** | Explain why the view is empty and what to do next. Reserve the accent color for the primary action. |
| **4.2.3 Errors** | Explain cause, effect and recovery without blame. Ensure contrast of at least 4.5:1 for body text and 3:1 for icons and large text. |
| **4.2.4 Long tasks** | Show progress after about one second. Test the last safe cancellation point, leaving and retrieving the original result after submission, and supported undo. Show the current stage of long AI tasks. |
| **4.2.5 Narrow screens and touch** | Define minimum usable width, allow sidebar collapse, prevent horizontal overflow in reading content and provide targets at least 24×24 px. |
| **4.2.6 Dark mode and preferences** | Use semantic color variables. Test dark mode contrast. Switch translucent surfaces to solid backgrounds with reduced transparency. |
| **4.2.7 Keyboard and focus** | Match Tab order to visual order. Keep focus visible. Esc closes overlays. Document common shortcuts. |
| **4.2.8 Accessibility** | Check WCAG 2.2 AA contrast for text and graphics. Convey important states beyond color. Test reduced motion. Verify accessible names for all controls with assistive technology. |
| **4.2.9 AI safety** | Identify generated work and limitations. Inject an incorrect suggestion and verify users can reject it, originals remain intact and nothing is sent inadvertently. Test preview and confirmation or complete undo for writes and sends. Retain non-AI access for high-risk actions. |
| **4.2.10 Task meaning** | Check layout and actual outcome against the task. For instance, saving a draft must leave it unpublished. |
| **4.2.11 Prototype comparison** | When a prototype exists, compare screenshots at the same width and state. Distinguish prototype matching from acceptance of the delivered product. |

### Independent trials and follow-up

Use representative material held out during development. Cover first use and repeat use, multiple devices, assistive input, errors, offline and duplicate submissions, narrow views, large text, responsiveness, layout stability and compatibility with old entry points and deep links.

After launch, interpret completion, abandonment, mistakes and recovery together. If faster tasks coincide with more accidental sends, address the accidental sends first.
