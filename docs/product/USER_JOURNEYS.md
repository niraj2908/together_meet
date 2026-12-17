# User journeys and permission changes

| Mode | Successful path | Failure or exit |
| --- | --- | --- |
| General meeting | Restricted host creates room and admits an unverified guest via QR | Locked room denies a forwarded code |
| Personal conversation | Caller moves from phone to laptop after confirming transfer | Cancel preserves the original session |
| Developer meeting | Team sketches architecture and opens a shared IDE snapshot | Read-only member cannot overwrite |
| Pair programming | Driver shares cursor and grants editing to partner | Disconnect stops execution and rechecks edit access |
| Technical interview | Candidate accepts assessment and runs sample tests | Hidden cases and panel notes stay private |
| HR interview | Recruiter schedules rounds and shares a resume with assigned panel | Declining transcription preserves participation |
| Classroom | Teacher assigns breakouts and bilingual captions | Returning student loses breakout access |
| Webinar | Audience asks moderated questions | Publishing requires promotion |
| Team standup | Member raises hand manually and bookmarks a decision | Personal bookmark stays private |
| Presentation | Presenter selects a window and optionally shares audio | Capture ending removes the track |
| Attended technical assistance | Owner verifies helper, approves viewing, then separately grants control | Emergency stop ends both locally |

Every mode uses the same admission service. Changing modes requires a fresh permission check and cannot silently expand consent.
