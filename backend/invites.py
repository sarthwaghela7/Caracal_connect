"""Calendar invites by email.

Each invite is an iCalendar (RFC 5545 / iTIP) METHOD:REQUEST attached to an email, the same format Google
Calendar and Outlook send, so Gmail, Outlook, Apple Mail and others show Accept / Decline and put the meeting
in the recipient's calendar. Edits resend it with a higher SEQUENCE; deletes send METHOD:CANCEL.

SMTP comes from the environment (any provider: Gmail app password, Resend, SendGrid, Mailgun, SES...):
    SMTP_HOST, SMTP_PORT (587 STARTTLS / 465 SSL), SMTP_USER, SMTP_PASS, SMTP_FROM (defaults to SMTP_USER)
Without SMTP_HOST nothing is emailed; invitees can still be sent the invite link by hand.
"""
import html
import logging
import os
import smtplib
import ssl
import time
from datetime import datetime, timezone
from email.message import EmailMessage
from email.utils import formataddr, make_msgid
from zoneinfo import ZoneInfo

log = logging.getLogger("connect.invites")


def enabled() -> bool:
    return bool(os.environ.get("SMTP_HOST"))


def _from_addr() -> str:
    return os.environ.get("SMTP_FROM") or os.environ.get("SMTP_USER", "")


def _utc(ts: float) -> str:
    return datetime.fromtimestamp(ts, timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def _esc(s: str) -> str:
    return str(s).replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\r\n", "\\n").replace("\n", "\\n")


def _fold(line: str) -> str:
    """Lines longer than 75 octets continue on the next line after a space (RFC 5545 3.1)."""
    b, out = line.encode(), []
    while len(b) > 75:
        cut = 75 if not out else 74
        while (b[cut] & 0xC0) == 0x80:  # don't split a UTF-8 character
            cut -= 1
        out.append(b[:cut].decode())
        b = b[cut:]
    out.append(b.decode())
    return "\r\n ".join(out)


def build_ics(room: dict, host: dict, inv: dict, base: str, method: str = "REQUEST") -> str:
    link = f"{base}/room/{room['code']}"
    start = room["starts_at"]
    end = start + room["duration"] * 60
    desc = (room.get("notes") or "").strip()
    desc = f"{desc}\n\n" if desc else ""
    desc += f"Join the meeting: {link}\nRespond or add to your calendar: {base}/invite/{inv['token']}"
    status = {"accepted": "ACCEPTED", "declined": "DECLINED"}.get(inv.get("status"), "NEEDS-ACTION")
    lines = [
        "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Connect//Meetings//EN", "CALSCALE:GREGORIAN", f"METHOD:{method}",
        "BEGIN:VEVENT",
        f"UID:{room['code']}@connect",
        f"SEQUENCE:{room.get('seq') or 0}",
        f"DTSTAMP:{_utc(time.time())}",
        f"DTSTART:{_utc(start)}",
        f"DTEND:{_utc(end)}",
        f"SUMMARY:{_esc(room['title'])}",
        f"DESCRIPTION:{_esc(desc)}",
        f"LOCATION:{_esc(link)}",
        f"URL:{link}",
        f"ORGANIZER;CN={_esc(host['name'])}:mailto:{host['email']}",
        f"ATTENDEE;CN={inv['email']};ROLE=REQ-PARTICIPANT;PARTSTAT={status};RSVP=TRUE:mailto:{inv['email']}",
        f"STATUS:{'CANCELLED' if method == 'CANCEL' else 'CONFIRMED'}",
        "TRANSP:OPAQUE",
    ]
    if method != "CANCEL":
        lines += ["BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:Meeting reminder", "TRIGGER:-PT10M", "END:VALARM"]
    lines += ["END:VEVENT", "END:VCALENDAR"]
    return "\r\n".join(_fold(l) for l in lines) + "\r\n"


def _when(room: dict) -> str:
    """Start time in the organizer's timezone (sent by their browser), else UTC."""
    try:
        tz = ZoneInfo(room.get("tz") or "UTC")
    except Exception:
        tz = ZoneInfo("UTC")
    s = datetime.fromtimestamp(room["starts_at"], tz)
    return f"{s.strftime('%a %d %b %Y, %H:%M')} {s.tzname()} · {room['duration']} min"


def _send(msg: EmailMessage) -> None:
    host, port = os.environ["SMTP_HOST"], int(os.environ.get("SMTP_PORT", "587"))
    user, pw = os.environ.get("SMTP_USER"), os.environ.get("SMTP_PASS")
    ctx = ssl.create_default_context()
    if port == 465:
        s = smtplib.SMTP_SSL(host, port, context=ctx, timeout=20)
    else:
        s = smtplib.SMTP(host, port, timeout=20)
        s.starttls(context=ctx)
    with s:
        if user:
            s.login(user, pw or "")
        s.send_message(msg)


def send_invite(room: dict, host: dict, inv: dict, base: str, method: str = "REQUEST") -> None:
    if not enabled():
        return
    try:
        cancel = method == "CANCEL"
        updated = not cancel and (room.get("seq") or 0) > 0
        title = room["title"]
        subject = f"{'Cancelled' if cancel else 'Updated invitation' if updated else 'Invitation'}: {title} @ {_when(room)}"
        link, page = f"{base}/room/{room['code']}", f"{base}/invite/{inv['token']}"
        msg = EmailMessage()
        msg["Subject"] = subject
        msg["From"] = formataddr((f"{host['name']} via Connect", _from_addr()))
        msg["To"] = inv["email"]
        msg["Reply-To"] = host["email"]
        msg["Message-ID"] = make_msgid(domain="connect")
        e = html.escape
        if cancel:
            text = f"{host['name']} cancelled \"{title}\" ({_when(room)})."
            body = f"<p><b>{e(host['name'])}</b> cancelled <b>{e(title)}</b><br>{e(_when(room))}</p>"
        else:
            notes = (room.get("notes") or "").strip()
            text = (f"{host['name']} invited you to \"{title}\"\n{_when(room)}\n\n{notes + chr(10) + chr(10) if notes else ''}"
                    f"Join: {link}\nAccept or decline: {page}\n")
            btn = "display:inline-block;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600;margin-right:8px"
            body = f"""<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:520px;color:#202124">
<p style="margin:0 0 4px;color:#5f6368">{e(host['name'])} invited you to</p>
<h2 style="margin:0 0 6px">{e(title)}</h2>
<p style="margin:0 0 16px;color:#3c4043">{e(_when(room))}</p>
{f'<p style="white-space:pre-wrap">{e(notes)}</p>' if notes else ''}
<p style="margin:18px 0">
<a href="{e(page)}?r=accepted" style="{btn};background:#1a73e8;color:#fff">Accept</a>
<a href="{e(page)}?r=declined" style="{btn};background:#f1f3f4;color:#202124">Decline</a>
<a href="{e(link)}" style="{btn};background:#f1f3f4;color:#202124">Join meeting</a></p>
<p style="font-size:13px;color:#5f6368">Meeting link: <a href="{e(link)}">{e(link)}</a></p></div>"""
        msg.set_content(text)
        msg.add_alternative(body, subtype="html")
        ics = build_ics(room, host, inv, base, method)
        # inline text/calendar part: what Gmail / Outlook / Apple Mail turn into RSVP buttons
        msg.add_alternative(ics.encode(), maintype="text", subtype="calendar", params={"method": method, "charset": "UTF-8"})
        # plus a regular attachment for clients that only import files
        msg.add_attachment(ics.encode(), maintype="application", subtype="ics", filename="invite.ics")
        _send(msg)
    except Exception:
        log.exception("could not email invite to %s", inv.get("email"))


def notify_host(r: dict, status: str, base: str) -> None:
    """Tell the organizer someone responded (from the invite page)."""
    if not enabled():
        return
    try:
        msg = EmailMessage()
        msg["Subject"] = f"{r['email']} {status} \"{r['title']}\""
        msg["From"] = formataddr(("Connect", _from_addr()))
        msg["To"] = r["host_email"]
        msg.set_content(f"{r['email']} {status} your meeting \"{r['title']}\" ({_when(r)}).\n\n{base}/calendar\n")
        _send(msg)
    except Exception:
        log.exception("could not notify host")
