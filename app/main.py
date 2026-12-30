from datetime import datetime, timezone
from hashlib import sha256
import json
import logging
from pathlib import Path
from typing import Literal
import os
from secrets import token_urlsafe

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from pydantic import BaseModel, Field
from vercel import blob

from .hosted_rounds import HostedRounds, Round
from .private_access import PrivateAccess


hosted = os.environ.get("VERCEL") == "1" or os.environ.get("MESSENGER_HOSTED") == "1"
hosted_rounds = HostedRounds(os.environ.get("MESSENGER_STATE_SECRET", "")) if hosted else None
private_access = PrivateAccess()
app = FastAPI(
    title="My Messenger",
    description="A simple messenger application built with FastAPI",
    version="1.0.0",
    docs_url=None if hosted or private_access.enabled else "/docs",
    redoc_url=None if hosted or private_access.enabled else "/redoc",
    openapi_url=None if hosted or private_access.enabled else "/openapi.json",
)

app_dir = Path(__file__).resolve().parent
templates = Jinja2Templates(directory=app_dir / "templates")
app.mount("/static", StaticFiles(directory=app_dir / "static"), name="static")
private_access.install(app, templates)

# Fictional defaults let the preview run without the owner's private file.
DEMO = {
    "delivery_id": "coffee-demo",
    "nickname": "Mochi",
    "clues": [
        "It’s something soft and round. I checked. It isn’t me.",
        "It’s a chewy rice cake from Japan.",
        "Sometimes it has ice cream inside. I am told this is an excellent idea.",
        "The last three letters sound like “chee”."
    ],
    "letter": [
        "Dear friend,",
        "I’m glad we got to share this year. The little moments with you are the ones I keep coming back to.",
        "Here’s to taking the good memories with us, leaving regrets behind, and making room for more happy moments in the new year.",
        "With care ♡"
    ],
    "wish": ["Here’s to more good coffee and long conversations.", "May the coming year surprise you in the nicest ways."]
}


class NearGuess(BaseModel):
    guess: str = Field(min_length=1, max_length=64)
    clue: str = Field(min_length=1)


class Delivery(BaseModel):
    delivery_id: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,64}$")
    nickname: str = Field(min_length=2, max_length=64)
    clues: list[str] = Field(min_length=3)
    near_guess: NearGuess | None = None
    success_line: str | None = None
    letter: list[str] = Field(min_length=1)
    wish: str | list[str] = Field(min_length=1)


content_file = app_dir.parent / "delivery.json"
preview_mode = not hosted and os.environ.get("MESSENGER_DEMO_ONLY") == "1"
if preview_mode:
    delivery = Delivery.model_validate(DEMO)
elif hosted:
    secret_delivery = os.environ.get("MESSENGER_DELIVERY_JSON")
    if not secret_delivery:
        raise RuntimeError("Set the MESSENGER_DELIVERY_JSON server-side secret.")
    try:
        delivery = Delivery.model_validate_json(secret_delivery)
    except ValueError:
        raise RuntimeError("MESSENGER_DELIVERY_JSON has invalid content.") from None
elif content_file.is_file():
    delivery = Delivery.model_validate_json(content_file.read_text(encoding="utf-8-sig"))
else:
    delivery = Delivery.model_validate(DEMO)

RECEIPT_COOKIE = "messenger_letter_read"


# Local game state. A restart clears rounds but leaves the browser receipt.
rounds: dict[str, Round] = {}


class RoundRequest(BaseModel):
    round_id: str = Field(min_length=1, max_length=64)


class SmileRating(RoundRequest):
    score: int = Field(strict=True, ge=1, le=10)


class HugAnswer(RoundRequest):
    answer: Literal["yes", "no"]


class Guess(RoundRequest):
    nickname: str = Field(min_length=1, max_length=64)


def get_round(payload: RoundRequest, request: Request) -> Round:
    if hosted_rounds:
        state = hosted_rounds.read(request, payload.round_id)
    else:
        state = rounds.get(payload.round_id)
    if state is None or state.owner != getattr(request.state, "messenger_session", None):
        raise HTTPException(status_code=410, detail="Please refresh to start a new game.")
    return state


def is_sealed(request: Request) -> bool:
    return request.cookies.get(RECEIPT_COOKIE) == delivery.delivery_id


def keepsakes() -> dict:
    return {"wish": delivery.wish}


@app.get("/")
async def home(request: Request):
    round_id = token_urlsafe(16)
    state = Round(owner=getattr(request.state, "messenger_session", None))
    response = templates.TemplateResponse(
        request=request,
        name="index.html",
        context={
            "round_id": round_id,
            "nickname_length": len(delivery.nickname),
            "skip_mission": hosted,
            "rating_preview": preview_mode,
        },
        headers={"Cache-Control": "no-store"},
    )
    if hosted_rounds:
        hosted_rounds.save(response, round_id, state)
    else:
        if len(rounds) >= 128:
            del rounds[next(iter(rounds))]
        rounds[round_id] = state
    return response


@app.post("/guess")
async def check_guess(guess: Guess, request: Request, response: Response):
    response.headers["Cache-Control"] = "no-store"
    name = guess.nickname.strip()
    if not name:
        raise HTTPException(status_code=422, detail="Please enter a nickname.")
    state = get_round(guess, request)
    private_access.check_guess_limit()
    answer = delivery.nickname
    normalized_name = name.casefold()
    if normalized_name == answer.casefold():
        state.solved = True
        if hosted_rounds:
            hosted_rounds.save(response, guess.round_id, state)
        return {
            "correct": True,
            "success_line": delivery.success_line,
            "keepsakes": keepsakes() if is_sealed(request) else None,
        }

    near_guess = delivery.near_guess
    if near_guess and normalized_name == near_guess.guess.casefold():
        return {"correct": False, "near_miss": True, "clue": near_guess.clue}

    clues = delivery.clues
    state.misses = min(state.misses + 1, len(clues))
    if hosted_rounds:
        hosted_rounds.save(response, guess.round_id, state)
    return {
        "correct": False,
        "clue": clues[state.misses - 1],
        "revealed": answer[:min(state.misses, len(answer) - 1)],
        "misses": state.misses,
    }


@app.post("/letter")
async def open_letter(payload: RoundRequest, request: Request, response: Response):
    response.headers["Cache-Control"] = "no-store"
    state = get_round(payload, request)
    if not state.solved:
        raise HTTPException(status_code=403, detail="Solve the nickname clue first.")
    if is_sealed(request):
        return {"keepsakes": keepsakes()}
    state.opened = True
    if hosted_rounds:
        hosted_rounds.save(response, payload.round_id, state)
    return {"letter": delivery.letter}


@app.post("/letter/finish")
async def finish_letter(payload: RoundRequest, request: Request, response: Response):
    response.headers["Cache-Control"] = "no-store"
    state = get_round(payload, request)
    if not state.solved or not state.opened:
        raise HTTPException(status_code=403, detail="Open the letter first.")
    response.set_cookie(
        RECEIPT_COOKIE,
        delivery.delivery_id,
        max_age=365 * 24 * 60 * 60,
        httponly=True,
        samesite="lax",
        secure=hosted or private_access.enabled or request.url.scheme == "https",
    )
    return keepsakes()

@app.post("/rating")
async def save_rating(payload: SmileRating, request: Request, response: Response):
    return await save_feedback(payload, request, response, "smile-ratings", {"score": payload.score})


@app.post("/hug-choice")
async def save_hug(payload: HugAnswer, request: Request, response: Response):
    return await save_feedback(payload, request, response, "hug-choices", {"answer": payload.answer})


class ReceiptTap(RoundRequest):
    choice: Literal["willsy", "no-willsy"]


@app.post("/receipt-tap")
async def save_receipt_tap(payload: ReceiptTap, request: Request, response: Response):
    return await save_feedback(payload, request, response, f"coffee-deals/{payload.choice}",
                               {"choice": payload.choice, "step": 1 if payload.choice == "willsy" else 2})


@app.post("/coffee-deal")
async def accept_coffee_deal(payload: RoundRequest, request: Request, response: Response):
    return await save_feedback(payload, request, response, "coffee-deals", {"answer": "deal"})


async def save_feedback(payload: RoundRequest, request: Request, response: Response, folder: str, fields: dict):
    response.headers["Cache-Control"] = "no-store"
    state = get_round(payload, request)
    if not state.solved or not is_sealed(request):
        raise HTTPException(status_code=403, detail="Finish reading the letter first.")
    private_access.check_guess_limit()
    if preview_mode:
        return {"saved": False, "preview": True}
    if not (os.environ.get("BLOB_STORE_ID") or os.environ.get("BLOB_READ_WRITE_TOKEN")):
        raise HTTPException(status_code=503, detail="Feedback storage is not configured.")
    # One object per delivery and puzzle round makes retries replace the same record.
    record_id = sha256(f"{delivery.delivery_id}:{payload.round_id}".encode()).hexdigest()
    record = {
        **fields,
        "recorded_at": datetime.now(timezone.utc).isoformat(),
        "delivery_id": delivery.delivery_id,
    }
    try:
        await blob.put_blob(
            f"{folder}/{record_id}.json",
            json.dumps(record).encode("utf-8"),
            access="private",
            content_type="application/json",
            allow_overwrite=True,
        )
    except Exception:
        logging.getLogger(__name__).warning("Feedback storage failed for %s.", folder)
        raise HTTPException(status_code=503, detail="Please try saving your response again.") from None
    return {"saved": True}
