from pathlib import Path
from typing import Any

from app.entities import DocumentRecord, DocumentUnit
from app.enums.document_file_type import DocumentFileType
from app.parsers.pdf_parser import LAYOUT_SCHEMA_VERSION, PDFParser


LAYOUT_KEY = "layout"


def _normalized_text_index(value: str) -> tuple[str, list[int]]:
    normalized: list[str] = []
    original_indexes: list[int] = []
    for index, character in enumerate(value):
        if character.isspace():
            if normalized and normalized[-1] != " ":
                normalized.append(" ")
                original_indexes.append(index)
            continue
        for lowered in character.lower():
            normalized.append(lowered)
            original_indexes.append(index)
    if normalized and normalized[-1] == " ":
        normalized.pop()
        original_indexes.pop()
    return "".join(normalized), original_indexes


def _verified_character_range(
    text_content: str,
    source_text: str,
    preferred_start: int,
) -> tuple[int, int] | None:
    normalized_content, original_indexes = _normalized_text_index(text_content)
    normalized_source, _ = _normalized_text_index(source_text)
    if not normalized_source or not original_indexes:
        return None

    matches: list[int] = []
    search_from = 0
    while search_from <= len(normalized_content) - len(normalized_source):
        candidate = normalized_content.find(normalized_source, search_from)
        if candidate < 0:
            break
        matches.append(candidate)
        search_from = candidate + 1
    if not matches:
        return None

    normalized_start = min(
        matches,
        key=lambda candidate: abs(original_indexes[candidate] - preferred_start),
    )
    normalized_end = normalized_start + len(normalized_source)
    return (
        original_indexes[normalized_start],
        original_indexes[normalized_end - 1] + 1,
    )


def _surface_locator(page_number: int) -> dict[str, Any]:
    return {
        "surface_number": page_number,
        "kind": "surface",
        "regions": [],
    }


def _layout_regions(
    layout: dict[str, Any] | None,
    *,
    start_char: int,
    end_char: int,
) -> list[dict[str, float]]:
    if not isinstance(layout, dict) or layout.get("schema_version") != LAYOUT_SCHEMA_VERSION:
        return []
    regions: list[dict[str, float]] = []
    seen: set[tuple[float, float, float, float]] = set()
    for span in layout.get("text_spans", []):
        if not isinstance(span, dict):
            continue
        if span.get("end", 0) <= start_char or span.get("start", 0) >= end_char:
            continue
        for region in span.get("regions", []):
            if not isinstance(region, dict):
                continue
            try:
                key = tuple(float(region[field]) for field in ("x", "y", "width", "height"))
            except (KeyError, TypeError, ValueError):
                continue
            if key in seen:
                continue
            seen.add(key)
            regions.append(
                {"x": key[0], "y": key[1], "width": key[2], "height": key[3]}
            )
    return regions


def resolve_citation_against_unit(
    unit: DocumentUnit,
    citation: dict[str, Any],
) -> dict[str, Any]:
    page_number = unit.page_number or unit.sequence_index + 1
    resolved = dict(citation)
    resolved["page"] = page_number
    verified_range = _verified_character_range(
        unit.text_content,
        str(citation.get("source_text", "")),
        int(citation.get("start_char", 0)),
    )
    if verified_range is None:
        resolved["locator"] = _surface_locator(page_number)
        return resolved

    start_char, end_char = verified_range
    resolved["start_char"] = start_char
    resolved["end_char"] = end_char
    raw_content = unit.raw_content_json or {}
    regions = _layout_regions(
        raw_content.get(LAYOUT_KEY),
        start_char=start_char,
        end_char=end_char,
    )
    resolved["locator"] = (
        {
            "surface_number": page_number,
            "kind": "regions",
            "regions": regions,
        }
        if regions
        else _surface_locator(page_number)
    )
    return resolved


def _has_current_layout(unit: DocumentUnit) -> bool:
    raw_content = unit.raw_content_json or {}
    layout = raw_content.get(LAYOUT_KEY)
    return isinstance(layout, dict) and layout.get("schema_version") == LAYOUT_SCHEMA_VERSION


class SourceLocatorService:
    def __init__(
        self,
        *,
        document_unit_repository,
        uploads_dir: Path,
        pdf_parser: PDFParser | None = None,
    ) -> None:
        self.document_unit_repository = document_unit_repository
        self.uploads_dir = uploads_dir
        self.pdf_parser = pdf_parser or PDFParser()

    def resolve(
        self,
        *,
        document: DocumentRecord,
        citations: list[dict[str, Any]],
    ) -> list[dict[str, Any]]:
        document_units = self.document_unit_repository.list_by_document(document.id)
        units = {unit.id: unit for unit in document_units}
        for citation in citations:
            unit_id = str(citation["document_unit_id"])
            if unit_id not in units:
                raise ValueError(f"DocumentUnit not found in document: {unit_id}")

        missing_layout_units = [
            unit for unit in document_units if not _has_current_layout(unit)
        ]
        if missing_layout_units:
            self._backfill_pdf_layouts(document, missing_layout_units)

        return [
            resolve_citation_against_unit(units[str(citation["document_unit_id"])], citation)
            for citation in citations
        ]

    def _backfill_pdf_layouts(
        self,
        document: DocumentRecord,
        units: list[DocumentUnit],
    ) -> None:
        if document.file_type != DocumentFileType.PDF:
            return
        file_path = self._safe_original_path(document.file_path)
        if file_path is None or not file_path.is_file():
            return
        try:
            parsed_pages = self.pdf_parser.parse(file_path.read_bytes())
        except (OSError, RuntimeError, ValueError):
            return
        pages_by_number = {page.get("page_number"): page for page in parsed_pages}
        for unit in units:
            page = pages_by_number.get(unit.page_number)
            if not page or page.get("content") != unit.text_content:
                continue
            layout = page.get(LAYOUT_KEY)
            if not isinstance(layout, dict):
                continue
            raw_content = dict(unit.raw_content_json or {})
            raw_content[LAYOUT_KEY] = layout
            unit.raw_content_json = raw_content
            self.document_unit_repository.save(unit)

    def _safe_original_path(self, stored_path: str) -> Path | None:
        uploads_root = self.uploads_dir.resolve()
        candidate = (uploads_root / Path(stored_path).name).resolve()
        try:
            candidate.relative_to(uploads_root)
        except ValueError:
            return None
        return candidate
