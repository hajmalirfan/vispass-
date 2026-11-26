"""Admin-only operations: OTP login + full application control."""

import random
import secrets
from datetime import datetime, time, timedelta

from fastapi import HTTPException, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.config import ADMIN_EMAIL, OTP_EXPIRE_MINUTES
from app.core.security import create_access_token, get_password_hash
from app.models.event import Event
from app.models.gate_pass import GatePass
from app.models.login_otp import LoginOTP
from app.models.registration import EventRegistration
from app.models.user import User
from app.schemas.user import TokenResponse, UserResponse
from app.services.email_service import send_login_otp_email

MAX_ATTEMPTS = 5


def _generate_otp() -> str:
    return f"{random.randint(1000, 9999)}"


def _ensure_admin_user(db: Session) -> User:
    """Auto-provision the Admin account on first OTP request."""
    admin = db.query(User).filter(User.email == ADMIN_EMAIL).first()
    if not admin:
        admin = User(
            email=ADMIN_EMAIL,
            role="Admin",
            # Unusable password — Admin can only sign in via email OTP.
            hashed_password=get_password_hash(secrets.token_urlsafe(32)),
        )
        db.add(admin)
        db.commit()
        db.refresh(admin)
    elif admin.role != "Admin":
        # The designated admin email always wins — upgrade it even if it was
        # previously registered under another role.
        admin.role = "Admin"
        db.commit()
        db.refresh(admin)
    return admin


def request_login_otp(db: Session, email: str) -> dict:
    email = email.lower().strip()
    if email != ADMIN_EMAIL:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="OTP login is reserved for the admin email.",
        )

    _ensure_admin_user(db)

    db.query(LoginOTP).filter(
        LoginOTP.email == email,
        LoginOTP.is_used.is_(False),
    ).update({"is_used": True})
    db.commit()

    otp = _generate_otp()
    db.add(
        LoginOTP(
            email=email,
            otp_code=otp,
            expires_at=datetime.utcnow() + timedelta(minutes=OTP_EXPIRE_MINUTES),
            is_used=False,
            attempts=0,
        )
    )
    db.commit()

    try:
        send_login_otp_email(to_email=email, otp_code=otp)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Could not send login OTP email: {exc}",
        )
    return {"message": "A 4-digit login OTP has been sent to the admin email."}


def verify_login_otp(db: Session, email: str, otp: str) -> TokenResponse:
    email = email.lower().strip()
    if email != ADMIN_EMAIL:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="OTP login is reserved for the admin email.",
        )

    admin = _ensure_admin_user(db)

    record = (
        db.query(LoginOTP)
        .filter(LoginOTP.email == email, LoginOTP.is_used.is_(False))
        .order_by(LoginOTP.created_at.desc())
        .first()
    )
    if not record:
        raise HTTPException(status_code=400, detail="No active OTP found. Request a new one.")
    if datetime.utcnow() > record.expires_at:
        record.is_used = True
        db.commit()
        raise HTTPException(status_code=400, detail="OTP expired. Request a new one.")
    if record.attempts >= MAX_ATTEMPTS:
        record.is_used = True
        db.commit()
        raise HTTPException(status_code=400, detail="Too many wrong attempts. Request a new OTP.")
    if record.otp_code != otp.strip():
        record.attempts += 1
        db.commit()
        raise HTTPException(status_code=400, detail="Invalid OTP.")

    record.is_used = True
    db.commit()

    access_token = create_access_token(
        data={"sub": admin.email, "role": admin.role, "user_id": admin.id},
        expires_delta=timedelta(minutes=60),
    )
    return TokenResponse(
        access_token=access_token,
        token_type="bearer",
        user=UserResponse(id=admin.id, email=admin.email, role=admin.role),
    )


def list_users(db: Session) -> list[User]:
    return db.query(User).order_by(User.id).all()


def delete_user(db: Session, user_id: int, current_admin: User) -> dict:
    if user_id == current_admin.id:
        raise HTTPException(status_code=400, detail="You cannot remove your own admin account.")
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found.")
    db.delete(user)
    db.commit()
    return {"message": f"User {user.email} removed."}


def admin_stats(db: Session) -> dict:
    users_by_role = dict(
        db.query(User.role, func.count(User.id)).group_by(User.role).all()
    )
    regs_by_status = dict(
        db.query(EventRegistration.status, func.count(EventRegistration.id))
        .group_by(EventRegistration.status)
        .all()
    )
    return {
        "total_users": db.query(func.count(User.id)).scalar(),
        "users_by_role": users_by_role,
        "total_events": db.query(func.count(Event.id)).scalar(),
        "registrations_by_status": regs_by_status,
        "total_gate_passes": db.query(func.count(GatePass.id)).scalar(),
        "checked_in": db.query(func.count(GatePass.id))
        .filter(GatePass.checked_in.is_(True))
        .scalar(),
    }


def admin_activity(db: Session) -> dict:
    today = datetime.utcnow().date()
    start_date = today - timedelta(days=13)
    since = datetime.combine(start_date, time.min)
    daily = {
        (start_date + timedelta(days=offset)).isoformat(): {
            "date": (start_date + timedelta(days=offset)).isoformat(),
            "users": 0,
            "applications": 0,
            "entries": 0,
        }
        for offset in range(14)
    }

    def add_daily_counts(query, metric: str) -> None:
        for activity_date, count in query:
            key = activity_date.isoformat() if hasattr(activity_date, "isoformat") else str(activity_date)
            if key in daily:
                daily[key][metric] += count

    add_daily_counts(
        db.query(func.date(User.created_at), func.count(User.id))
        .filter(User.role != "Admin", User.created_at >= since)
        .group_by(func.date(User.created_at))
        .all(),
        "users",
    )
    add_daily_counts(
        db.query(func.date(EventRegistration.created_at), func.count(EventRegistration.id))
        .filter(EventRegistration.created_at >= since)
        .group_by(func.date(EventRegistration.created_at))
        .all(),
        "applications",
    )
    for timestamp_column in (GatePass.checked_in_at, GatePass.checked_out_at):
        add_daily_counts(
            db.query(func.date(timestamp_column), func.count(GatePass.id))
            .filter(timestamp_column >= since)
            .group_by(func.date(timestamp_column))
            .all(),
            "entries",
        )

    logs = []

    def add_log(log_id: str, action: str, email: str, role: str, detail: str, timestamp: datetime) -> None:
        logs.append(
            {
                "id": log_id,
                "action": action,
                "user_email": email,
                "role": role,
                "detail": detail,
                "timestamp": timestamp.isoformat(),
            }
        )

    for user in (
        db.query(User)
        .filter(User.role != "Admin", User.created_at >= since)
        .order_by(User.created_at.desc())
        .limit(100)
        .all()
    ):
        add_log(
            f"user-{user.id}",
            "Account created",
            user.email,
            user.role,
            f"{user.role} account registered",
            user.created_at,
        )

    for event, email, role in (
        db.query(Event, User.email, User.role)
        .join(User, Event.host_id == User.id)
        .filter(Event.created_at >= since)
        .order_by(Event.created_at.desc())
        .limit(100)
        .all()
    ):
        add_log(
            f"event-{event.id}",
            "Event created",
            email,
            role,
            event.title,
            event.created_at,
        )

    for registration, event_title, account_email in (
        db.query(EventRegistration, Event.title, User.email)
        .join(Event, EventRegistration.event_id == Event.id)
        .outerjoin(User, EventRegistration.visitor_id == User.id)
        .filter(EventRegistration.created_at >= since)
        .order_by(EventRegistration.created_at.desc())
        .limit(100)
        .all()
    ):
        add_log(
            f"application-{registration.id}",
            "Application submitted",
            account_email or registration.visitor_email,
            "Visitor",
            event_title,
            registration.created_at,
        )

    for timestamp_column, action in (
        (GatePass.checked_in_at, "Checked in"),
        (GatePass.checked_out_at, "Checked out"),
    ):
        for gate_pass, event_title, visitor_email, account_email in (
            db.query(GatePass, Event.title, EventRegistration.visitor_email, User.email)
            .join(EventRegistration, GatePass.registration_id == EventRegistration.id)
            .join(Event, EventRegistration.event_id == Event.id)
            .outerjoin(User, EventRegistration.visitor_id == User.id)
            .filter(timestamp_column >= since)
            .order_by(timestamp_column.desc())
            .limit(100)
            .all()
        ):
            timestamp = getattr(gate_pass, timestamp_column.key)
            add_log(
                f"gate-pass-{gate_pass.id}-{action.lower().replace(' ', '-')}",
                action,
                account_email or visitor_email,
                "Visitor",
                event_title,
                timestamp,
            )

    logs.sort(key=lambda item: item["timestamp"], reverse=True)
    return {"daily_activity": list(daily.values()), "recent_activity": logs[:100]}
