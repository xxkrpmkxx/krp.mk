# Security

## Reporting

Report a flaw privately through the repository's *Security* tab once it is published. Please don't open a public issue for it.

## What is protected, and how

The app is made for one person on one computer.

| Risk | What is done |
| --- | --- |
| Another web page talks to the local server | Requests must name a known host, come from the app's own origin, and carry an `X-KRPMK` header to change anything |
| Someone on the network opens it | Listens on 127.0.0.1 only. There are **no user accounts**: put a reverse proxy with sign-in in front before exposing it, and set `KRPMK_ALLOWED_HOSTS` |
| A source's address points into your network | Every name is looked up and checked at the moment of connecting, on each redirect too. Private addresses need an explicit choice for that source |
| A source sends something hostile | Sizes and times are limited, XML entities are refused, HTML becomes plain text, only http(s) links are kept, and a strict content policy blocks foreign scripts. Imported text is never run or taken as an instruction |
| Another page opens the scanner | Its connection checks host and origin itself. One receiver is used at a time, and is let go when the page closes |
| Somebody uses Places to follow a person | Only towns can be watched, never an address or a name. No user names from the forum, no registration numbers of aircraft, no private boats, and talk is deleted after 14 days |
| A camera's address leads somewhere it shouldn't | Pictures come through the server, only from the lists it has read, never from a private network, and only as JPEG, PNG or WebP |
| A headline tries to do something through a notification | It is passed as plain text, never through a shell, with markup escaped |
| Keys leak | Kept in `secrets.json`, readable by you only. Never in the database, the interface, the log or an export, and never sent along on a redirect. The file is not encrypted |
| Private material slips out | Your own sources are private by default and left out of every export, which says how many it left out |

## What leaves the computer

Requests to the sources in *Sources*, with a general program name and nothing about you. Map pictures from NASA if you choose a satellite style. When you press *Listen* or zap to a channel, the station, receiver, YouTube, Wikimedia, NASA or NOAA that has it, which then sees your address. Receivers and videos run in a closed frame that can't read or move the app. A place you set stays in the browser.
