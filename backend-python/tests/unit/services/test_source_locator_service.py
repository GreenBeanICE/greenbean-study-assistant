from app.entities import DocumentUnit
from app.services.source_locator_service import resolve_citation_against_unit


def _layout_span(start: int, end: int, *, y: float) -> dict:
    return {
        "start": start,
        "end": end,
        "regions": [
            {"x": 0.1, "y": y, "width": 0.35, "height": 0.04},
        ],
    }


def _unit_with_repeated_source() -> DocumentUnit:
    text = "Repeated source. Other text. Repeated source"
    first_start = text.index("Repeated source")
    second_start = text.rindex("Repeated source")
    return DocumentUnit(
        id="unit-repeat",
        document_id="document-1",
        sequence_index=0,
        page_number=7,
        text_content=text,
        raw_content_json={
            "layout": {
                "schema_version": 1,
                "surface": {"number": 7, "width": 600, "height": 800},
                "text_spans": [
                    _layout_span(first_start, first_start + len("Repeated source"), y=0.2),
                    _layout_span(second_start, second_start + len("Repeated source"), y=0.7),
                ],
            }
        },
    )


def test_resolver_corrects_wrong_range_and_uses_document_unit_page():
    unit = _unit_with_repeated_source()
    expected_start = unit.text_content.rindex("Repeated source")

    resolved = resolve_citation_against_unit(
        unit,
        {
            "id": "citation-1",
            "document_unit_id": unit.id,
            "source_text": "Repeated source",
            "start_char": expected_start - 2,
            "end_char": expected_start + 2,
        },
    )

    assert resolved["start_char"] == expected_start
    assert resolved["end_char"] == expected_start + len("Repeated source")
    assert resolved["locator"] == {
        "surface_number": 7,
        "kind": "regions",
        "regions": [
            {"x": 0.1, "y": 0.7, "width": 0.35, "height": 0.04},
        ],
    }


def test_resolver_normalizes_whitespace_before_correcting_range():
    unit = DocumentUnit(
        id="unit-lines",
        document_id="document-1",
        sequence_index=0,
        page_number=3,
        text_content="Supervised\n   learning improves results",
        raw_content_json={
            "layout": {
                "schema_version": 1,
                "surface": {"number": 3, "width": 600, "height": 800},
                "text_spans": [
                    _layout_span(0, 10, y=0.2),
                    _layout_span(14, 22, y=0.25),
                ],
            }
        },
    )

    resolved = resolve_citation_against_unit(
        unit,
        {
            "id": "citation-lines",
            "document_unit_id": unit.id,
            "source_text": "Supervised learning",
            "start_char": 0,
            "end_char": 19,
        },
    )

    assert resolved["locator"]["kind"] == "regions"
    assert len(resolved["locator"]["regions"]) == 2


def test_resolver_safely_falls_back_when_source_text_is_not_verifiable():
    unit = _unit_with_repeated_source()

    resolved = resolve_citation_against_unit(
        unit,
        {
            "id": "citation-missing",
            "document_unit_id": unit.id,
            "source_text": "Invented source text",
            "start_char": 0,
            "end_char": 20,
        },
    )

    assert resolved["locator"] == {
        "surface_number": 7,
        "kind": "surface",
        "regions": [],
    }
