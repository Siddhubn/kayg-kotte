"""Optional local QR SVG rendering. No service or camera access."""
from __future__ import annotations

from typing import cast

from .codec import HandoffError


def qr_text(capsule: str) -> str:
    if not isinstance(capsule,str) or not capsule.startswith('ah1:') or not capsule.isascii() or any(ord(c)<33 or ord(c)>126 for c in capsule):
        raise HandoffError('INVALID_INPUT')
    if len(capsule)>900:
        raise HandoffError('QR_TOO_LARGE')
    return capsule


def render_svg(capsule: str) -> bytes:
    """Render a small encrypted capsule with the optional qrcode package."""
    qr_text(capsule)
    try:
        import qrcode  # type: ignore[import-untyped]
        from qrcode.image.svg import SvgPathImage  # type: ignore[import-untyped]
    except ImportError:
        raise HandoffError('QR_UNAVAILABLE') from None
    image = qrcode.make(capsule,error_correction=qrcode.constants.ERROR_CORRECT_M,
                        image_factory=SvgPathImage,box_size=10,border=4)
    return cast(bytes, image.to_string())
