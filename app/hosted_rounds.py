from dataclasses import asdict, dataclass
import re

from itsdangerous import BadData, URLSafeTimedSerializer
from starlette.requests import Request
from starlette.responses import Response


@dataclass
class Round:
    owner: str | None = None
    misses: int = 0
    solved: bool = False
    opened: bool = False


class HostedRounds:
    """Carry puzzle progress across serverless workers in a signed cookie."""

    max_age = 3 * 60 * 60

    def __init__(self, secret: str):
        if len(secret) < 32:
            raise RuntimeError("Set MESSENGER_STATE_SECRET to a random secret for hosted mode.")
        self.signer = URLSafeTimedSerializer(secret, salt="messenger-round-v1")

    @staticmethod
    def cookie_name(round_id: str) -> str:
        return f"__Host-messenger_round_{round_id}"

    def read(self, request: Request, round_id: str) -> Round | None:
        if not re.fullmatch(r"[A-Za-z0-9_-]{22}", round_id):
            return None
        token = request.cookies.get(self.cookie_name(round_id))
        if not token:
            return None
        try:
            payload = self.signer.loads(token, max_age=self.max_age)
            if payload["round_id"] == round_id:
                return Round(**payload["state"])
        except (BadData, KeyError, TypeError):
            return None
        return None

    def save(self, response: Response, round_id: str, state: Round) -> None:
        token = self.signer.dumps({"round_id": round_id, "state": asdict(state)})
        response.set_cookie(
            self.cookie_name(round_id), token, max_age=self.max_age,
            secure=True, httponly=True, samesite="lax", path="/",
        )
