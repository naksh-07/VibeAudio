#!/usr/bin/env python3
"""
VibeAudio v4 — Optional PC Forced-Alignment Helper (Word + Sentence `.sync.json`)

Turns any VibeAudio `.ebook.json` + matching chapter audio files into an exact
word- & sentence-level `.sync.json` sidecar (0% phone CPU, Whispersync-grade karaoke).

Supports:
  - English (`eng`) & Hindi (`hin`) + 150+ languages via Meta MMS-FA (`ctc-forced-aligner`)
  - Optional Hindi alternative: AI4Bharat IndicConformer CTC (`indic-ts`)

Setup (PC only, zero Android APK impact):
  pip install ctc-forced-aligner torch torchaudio

Usage:
  python scripts/align_book.py \
    --ebook "hp1_en.ebook.json" \
    --audio-dir "D:/Audiobooks/HP1_EN" \
    --lang eng \
    --out "hp1_en.sync.json"

Copy the generated `.sync.json` (and `.ebook.json`) to:
  <Phone>/Documents/VibeAudio/Ebooks/
or import it inside Immersion Reader -> Aa -> + Sync.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

AUDIO_EXTS = {".mp3", ".m4b", ".m4a", ".ogg", ".opus", ".flac", ".wav", ".aac"}


def match_chapter_num(name: str) -> int | None:
    trans = str.maketrans("०१२३४५६७८९", "0123456789")
    s = name.translate(trans).strip()
    lower = s.lower()
    if "opening credit" in lower or "end credit" in lower or "copyright" in lower:
        return None
    m = re.match(r"^[—–\-*\s]*(?:\d+[.\s_-]+)?(?:chapter|ch|अध्याय|भाग)\.?\s*[-–—:]*\s*(\d{1,3})\b", s, re.I)
    return int(m.group(1)) if m else None


def map_audio_by_chapter(audio_dir: Path) -> dict[int, Path]:
    files = sorted(p for p in audio_dir.iterdir() if p.is_file() and p.suffix.lower() in AUDIO_EXTS)
    by_num: dict[int, Path] = {}
    for p in files:
        num = match_chapter_num(p.stem)
        if num is not None and num not in by_num:
            by_num[num] = p
    return by_num


def align_chapter_ctc(
    audio_path: Path,
    sentences: list[dict[str, Any]],
    lang: str,
    device: str,
    batch_size: int,
) -> list[dict[str, Any]]:
    import torch
    from ctc_forced_aligner import (
        generate_emissions,
        get_alignments,
        get_spans,
        load_alignment_model,
        load_audio,
        postprocess_results,
        preprocess_text,
    )

    if not hasattr(align_chapter_ctc, "_model_cache"):
        model, tokenizer = load_alignment_model(device, dtype=torch.float16 if device == "cuda" else torch.float32)
        align_chapter_ctc._model_cache = (model, tokenizer)  # type: ignore[attr-defined]
    model, tokenizer = align_chapter_ctc._model_cache  # type: ignore[attr-defined]

    audio_waveform = load_audio(str(audio_path), model.dtype, model.device)
    emissions, stride = generate_emissions(model, audio_waveform, batch_size=batch_size)

    sent_word_counts: list[int] = []
    flat_words: list[str] = []
    for sent in sentences:
        ws = [w for w in sent.get("text", "").split() if w.strip()]
        sent_word_counts.append(len(ws))
        flat_words.extend(ws)

    full_text = " ".join(flat_words)
    if not full_text.strip():
        return []

    romanize = lang != "eng"
    tokens_starred, text_starred = preprocess_text(full_text, romanize=romanize, language=lang)
    segments, scores, blank_token = get_alignments(emissions, tokens_starred, tokenizer)
    spans = get_spans(tokens_starred, segments, blank_token)
    word_timestamps = postprocess_results(text_starred, spans, stride, scores)

    out: list[dict[str, Any]] = []
    cursor = 0
    total_aligned = len(word_timestamps)
    for sent, wcount in zip(sentences, sent_word_counts):
        if wcount == 0 or cursor >= total_aligned:
            continue
        end_cursor = min(total_aligned, cursor + wcount)
        slice_wt = word_timestamps[cursor:end_cursor]
        cursor = end_cursor
        if not slice_wt:
            continue
        words_out = [
            {
                "text": str(w.get("text", "")).strip(),
                "startMs": max(0, int(round(float(w["start"]) * 1000.0))),
                "endMs": max(0, int(round(float(w["end"]) * 1000.0))),
            }
            for w in slice_wt
        ]
        s_start = words_out[0]["startMs"]
        s_end = max(s_start + 100, words_out[-1]["endMs"])
        out.append(
            {
                "sentenceId": sent["id"],
                "startMs": s_start,
                "endMs": s_end,
                "words": words_out,
            }
        )
    return out


def main() -> int:
    parser = argparse.ArgumentParser(description="Align VibeAudio .ebook.json with chapter audio into .sync.json")
    parser.add_argument("--ebook", required=True, help="Path to .ebook.json")
    parser.add_argument("--audio-dir", required=True, help="Directory with chapter audio files")
    parser.add_argument("--lang", default="eng", help="ISO 639-3 code (eng, hin, etc.)")
    parser.add_argument("--out", required=True, help="Output .sync.json path")
    parser.add_argument("--chapters", default="", help="Optional comma-separated chapter numbers (e.g. 1,2)")
    parser.add_argument("--batch-size", type=int, default=8, help="Batch size for emissions")
    parser.add_argument("--device", default="auto", choices=["auto", "cuda", "cpu"], help="Torch device")
    args = parser.parse_args()

    ebook_path = Path(args.ebook)
    audio_dir = Path(args.audio_dir)
    if not ebook_path.is_file() or not audio_dir.is_dir():
        print("Error: --ebook must be a file and --audio-dir must be a directory.", file=sys.stderr)
        return 1

    try:
        import torch  # noqa: F401
        import ctc_forced_aligner  # noqa: F401
    except ImportError:
        print("Install dependencies first: pip install ctc-forced-aligner torch torchaudio", file=sys.stderr)
        return 2

    device = args.device
    if device == "auto":
        device = "cuda" if __import__("torch").cuda.is_available() else "cpu"

    ebook = json.loads(ebook_path.read_text(encoding="utf-8"))
    audio_map = map_audio_by_chapter(audio_dir)
    only_chapters = {int(x.strip()) for x in args.chapters.split(",") if x.strip().isdigit()}

    chapter_alignments: dict[str, list[dict[str, Any]]] = {}
    for ch in ebook.get("chapters", []):
        ch_num = int(ch.get("chapterNum", -1))
        if only_chapters and ch_num not in only_chapters:
            continue
        audio_path = audio_map.get(ch_num)
        if not audio_path:
            print(f"[skip] Ch {ch_num}: no matching audio file in {audio_dir}")
            continue
        print(f"[align] Ch {ch_num} <- {audio_path.name} ({len(ch.get('sentences', []))} sentences, {device})")
        aligned = align_chapter_ctc(audio_path, ch.get("sentences", []), args.lang, device, args.batch_size)
        chapter_alignments[str(ch_num)] = aligned
        print(f"[done]  Ch {ch_num}: aligned {len(aligned)} sentences with word timestamps")

    out_obj = {
        "schemaVersion": 1,
        "key": f"{ebook.get('bookId', 'book')}:{ebook.get('lang', 'en')}",
        "bookId": ebook.get("bookId", "book"),
        "lang": ebook.get("lang", "en"),
        "source": "forced_align",
        "chapterAlignments": chapter_alignments,
        "updatedAt": __import__("datetime").datetime.now(__import__("datetime").timezone.utc).isoformat().replace("+00:00", "Z"),
    }
    out_path = Path(args.out)
    out_path.write_text(json.dumps(out_obj, ensure_ascii=False), encoding="utf-8")
    print(f"\nSaved {out_path} ({len(chapter_alignments)} chapters). Drop it in Documents/VibeAudio/Ebooks/ or import via Reader -> Aa -> + Sync.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
