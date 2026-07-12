"""原始文档来源接口的 API 合约测试。"""

from pathlib import Path
import sqlite3
from unittest.mock import patch

from fastapi.testclient import TestClient
import pytest

from app.api.document_controller import get_db_session, get_uploads_dir
from app.db.init_db import initialize_database
from app.db.orm import create_database_engine, create_session_factory
from app.entities import DocumentRecord, DocumentUnit
from app.enums.document_file_type import DocumentFileType
from app.enums.document_status import DocumentStatus
from app.main import app
from app.repositories.document_repository import DocumentRepository
from app.repositories.document_unit_repository import DocumentUnitRepository
from app.parsers.pdf_parser import PDFParser


def _load_test_sqlite_vec(connection: sqlite3.Connection) -> None:
    connection.create_function("vec_version", 0, lambda: "test-sqlite-vec")


@pytest.fixture
def source_document_api(tmp_path: Path, text_two_pages_pdf_bytes: bytes):
    database_path = tmp_path / "source-document.sqlite3"
    initialize_database(
        database_path=database_path,
        sqlite_vec_loader=_load_test_sqlite_vec,
        embedding_dimension=8,
    )
    engine = create_database_engine(
        database_path,
        sqlite_vec_loader=_load_test_sqlite_vec,
    )
    session_factory = create_session_factory(engine)
    uploads_dir = tmp_path / "uploads"
    uploads_dir.mkdir()
    stored_pdf = uploads_dir / "course.pdf"
    stored_pdf.write_bytes(text_two_pages_pdf_bytes)

    document = DocumentRecord(
        id="document-source-pdf",
        workspace_id="workspace-1",
        title="Course",
        original_filename="course.pdf",
        file_type=DocumentFileType.PDF,
        file_path="data/uploads/course.pdf",
        file_hash="pdf-version-1",
        status=DocumentStatus.PARSED,
        page_count=2,
    )
    with session_factory() as session:
        DocumentRepository(session).save(document)
        parsed_pages = PDFParser().parse(text_two_pages_pdf_bytes)
        cumulative_offset = 0
        for index, page in enumerate(parsed_pages):
            text = page["content"]
            DocumentUnitRepository(session).save(
                DocumentUnit(
                    id=f"source-unit-{index + 1}",
                    document_id=document.id,
                    sequence_index=index,
                    page_number=index + 1,
                    text_content=text,
                    start_char=cumulative_offset,
                    end_char=cumulative_offset + len(text),
                    raw_content_json={"legacy_page": index + 1},
                    parser_name="PDFParser",
                    parser_version="1.0.0",
                )
            )
            cumulative_offset += len(text)
        session.commit()

    def override_db_session():
        session = session_factory()
        try:
            yield session
        finally:
            session.close()

    app.dependency_overrides.clear()
    app.dependency_overrides[get_db_session] = override_db_session
    app.dependency_overrides[get_uploads_dir] = lambda: uploads_dir
    try:
        with TestClient(app) as client:
            yield client, text_two_pages_pdf_bytes, uploads_dir, session_factory
    finally:
        app.dependency_overrides.clear()
        engine.dispose()


def test_get_document_content_returns_inline_pdf(source_document_api):
    client, expected_bytes, _, _ = source_document_api

    response = client.get("/api/documents/document-source-pdf/content")

    assert response.status_code == 200
    assert response.content == expected_bytes
    assert response.headers["content-type"].startswith("application/pdf")
    assert response.headers["content-disposition"].startswith("inline")
    assert "course.pdf" in response.headers["content-disposition"]


def test_get_document_source_view_returns_format_neutral_descriptor(source_document_api):
    client, _, _, _ = source_document_api

    response = client.get("/api/documents/document-source-pdf/source-view")

    assert response.status_code == 200
    assert response.json() == {
        "code": 200,
        "message": "文档来源视图获取成功",
        "data": {
            "document_id": "document-source-pdf",
            "file_type": "pdf",
            "render_kind": "pdf",
            "content_url": "/api/documents/document-source-pdf/content",
            "surface_count": 2,
            "version": "pdf-version-1",
        },
    }


@pytest.mark.parametrize("suffix", ["content", "source-view"])
def test_document_source_endpoint_returns_404_for_unknown_document(
    source_document_api,
    suffix: str,
):
    client, _, _, _ = source_document_api

    response = client.get(f"/api/documents/missing-document/{suffix}")

    assert response.status_code == 404


def test_document_content_returns_404_when_original_file_is_missing(source_document_api):
    client, _, _, session_factory = source_document_api
    missing_document = DocumentRecord(
        id="missing-file-document",
        workspace_id="workspace-1",
        title="Missing",
        original_filename="missing.pdf",
        file_type=DocumentFileType.PDF,
        file_path="data/uploads/missing.pdf",
        status=DocumentStatus.PARSED,
        page_count=1,
    )
    with session_factory() as session:
        DocumentRepository(session).save(missing_document)
        session.commit()

    response = client.get("/api/documents/missing-file-document/content")

    assert response.status_code == 404
    assert "course.pdf" not in response.text


def test_document_content_never_reads_file_outside_uploads_directory(
    source_document_api,
    tmp_path: Path,
):
    client, _, _, session_factory = source_document_api
    outside_file = tmp_path / "outside-secret.pdf"
    outside_file.write_bytes(b"private-local-file")
    outside_document = DocumentRecord(
        id="outside-document",
        workspace_id="workspace-1",
        title="Outside",
        original_filename="outside-secret.pdf",
        file_type=DocumentFileType.PDF,
        file_path=str(outside_file),
        status=DocumentStatus.PARSED,
        page_count=1,
    )
    with session_factory() as session:
        DocumentRepository(session).save(outside_document)
        session.commit()

    response = client.get("/api/documents/outside-document/content")

    assert response.status_code == 404
    assert response.content != b"private-local-file"


def _locator_request(
    source_text: str = "SonarQube Cloud",
    document_unit_id: str = "source-unit-1",
) -> dict:
    return {
        "citations": [
            {
                "id": "citation-source-1",
                "document_unit_id": document_unit_id,
                "source_text": source_text,
                "start_char": 0,
                "end_char": 4,
            }
        ]
    }


def test_resolve_source_locators_backfills_legacy_layout_and_corrects_range(
    source_document_api,
):
    client, _, _, session_factory = source_document_api
    with session_factory() as session:
        before = DocumentUnitRepository(session).get_by_id("source-unit-1")
    assert before is not None
    assert "layout" not in (before.raw_content_json or {})
    expected_start = before.text_content.index("SonarQube Cloud")

    response = client.post(
        "/api/documents/document-source-pdf/source-locators/resolve",
        json=_locator_request(),
    )

    assert response.status_code == 200
    citation = response.json()["data"]["citations"][0]
    assert citation["page"] == 1
    assert citation["start_char"] == expected_start
    assert citation["end_char"] == expected_start + len("SonarQube Cloud")
    assert citation["locator"]["surface_number"] == 1
    assert citation["locator"]["kind"] == "regions"
    assert citation["locator"]["regions"]
    with session_factory() as session:
        updated = DocumentUnitRepository(session).get_by_id("source-unit-1")
    assert updated is not None
    assert updated.raw_content_json["legacy_page"] == 1
    assert updated.raw_content_json["layout"]["schema_version"] == 1


def test_resolve_source_locators_reuses_persisted_layout(source_document_api):
    client, _, _, _ = source_document_api
    first_response = client.post(
        "/api/documents/document-source-pdf/source-locators/resolve",
        json=_locator_request(),
    )
    assert first_response.status_code == 200

    with patch("app.parsers.pdf_parser.fitz.open", side_effect=AssertionError("must reuse layout")):
        second_response = client.post(
            "/api/documents/document-source-pdf/source-locators/resolve",
            json=_locator_request("Evaluation.", "source-unit-2"),
        )

    assert second_response.status_code == 200
    second_citation = second_response.json()["data"]["citations"][0]
    assert second_citation["page"] == 2
    assert second_citation["locator"]["kind"] == "regions"


def test_resolve_source_locators_falls_back_without_overwriting_when_pdf_is_missing(
    source_document_api,
):
    client, _, _, session_factory = source_document_api
    missing_document = DocumentRecord(
        id="missing-layout-document",
        workspace_id="workspace-1",
        title="Missing layout",
        original_filename="missing-layout.pdf",
        file_type=DocumentFileType.PDF,
        file_path="data/uploads/missing-layout.pdf",
        status=DocumentStatus.PARSED,
        page_count=1,
    )
    missing_unit = DocumentUnit(
        id="missing-layout-unit",
        document_id=missing_document.id,
        sequence_index=0,
        page_number=1,
        text_content="Verifiable source text",
        raw_content_json={"legacy": True},
    )
    with session_factory() as session:
        DocumentRepository(session).save(missing_document)
        DocumentUnitRepository(session).save(missing_unit)
        session.commit()

    response = client.post(
        "/api/documents/missing-layout-document/source-locators/resolve",
        json={
            "citations": [
                {
                    "id": "missing-layout-citation",
                    "document_unit_id": missing_unit.id,
                    "source_text": "Verifiable source text",
                    "start_char": 0,
                    "end_char": len("Verifiable source text"),
                }
            ]
        },
    )

    assert response.status_code == 200
    citation = response.json()["data"]["citations"][0]
    assert citation["locator"] == {
        "surface_number": 1,
        "kind": "surface",
        "regions": [],
    }
    with session_factory() as session:
        unchanged = DocumentUnitRepository(session).get_by_id(missing_unit.id)
    assert unchanged is not None
    assert unchanged.raw_content_json == {"legacy": True}
