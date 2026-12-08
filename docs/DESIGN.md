# Kairo — design guide

Mock-ups: https://claude.ai/artifact/UgRQuK5fu1UHkEGdbCNQKw (boards: How it works, Today, Daily reminder in chat, Connect your tools). The mock-ups say "Your PA"; the product name is **Kairo**.

## Look
- Calm, practical, no gradients, no emoji. Cards on a light grey ground.
- Fonts: **Space Grotesk** (headings, numbers, logo), **Inter** (everything else). Load from Google Fonts.
- Logo: rounded square in the accent colour with white "K".

## Colours
| Token | Value | Use |
|---|---|---|
| ground | `#F5F6F8` | page background |
| surface | `#FFFFFF` | cards, side menu |
| border | `#E3E5EA` | card borders, dividers |
| ink | `#14161B` | main text |
| muted | `#555B66` | secondary text (passes 4.5:1 on ground and surface) |
| accent | `#3B4FE0` | primary buttons, active nav, links |
| accent-soft | `#EEF0FD` / text `#2A3AB8` | active nav background, "today" due pill |
| success | `#138A5E` | check marks, "Connected" |
| warning | `#B54708`; pill bg `#FDF0E6`, text `#A6420A` | overdue |
| neutral pill | bg `#F0F2F5`, text `#3A3F49` | source badges, "later" due pill |
| dark panel | `#14161B` with text `#D5D8DE` | "Helpful, never annoying" style callouts |

Source dots: Jira `#2F6FEB`, Gmail `#C5221F`, Google Chat `#138A5E`.

## Shape and spacing
- Radius: cards 14px, inputs/buttons 10px, pills fully round.
- Spacing scale: 4, 8, 12, 16, 24, 32, 40.
- Touch targets at least 44px tall for primary buttons.

## Voice
Kairo speaks briefly and in first person: "Done. Here's what I updated:", "I'll check in on the test plan at 15:00." Never nags: reminders are grouped, quiet hours are respected, every change can be undone.
