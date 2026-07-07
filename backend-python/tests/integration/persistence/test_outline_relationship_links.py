import sqlite3

import pytest

from app.db.init_db import initialize_database
from app.db.orm import create_database_engine, create_session_factory
from app.entities import DocumentRecord, DocumentUnit
from app.enums import DocumentFileType
from app.repositories.chunk_repository import ChunkRepository
from app.repositories.document_repository import DocumentRepository
from app.repositories.document_unit_repository import DocumentUnitRepository
from app.repositories.section_repository import SectionRepository
from app.services.document_lifecycle_service import DocumentLifecycleService
from app.services.section_service import OutlineConfirmationService


def load_test_sqlite_vec(connection: sqlite3.Connection) -> None:
    connection.create_function("vec_version", 0, lambda: "test-sqlite-vec")


@pytest.fixture
def session_factory(tmp_path):
    result = initialize_database(
        data_dir=tmp_path / "data",
        sqlite_vec_loader=load_test_sqlite_vec,
        embedding_dimension=8,
    )
    engine = create_database_engine(
        result.database_path,
        sqlite_vec_loader=load_test_sqlite_vec,
    )
    yield create_session_factory(engine)
    engine.dispose()


def test_confirm_outline_persists_section_unit_and_chunk_section_links(
    session_factory,
):
    document = DocumentRecord(
        workspace_id="workspace_1",
        title="Intro IA",
        original_filename="intro.pdf",
        file_type=DocumentFileType.PDF,
        file_path="data/uploads/intro.pdf",
        page_count=2,
    )
    first_unit = DocumentUnit(
        document_id=document.id,
        sequence_index=0,
        text_content="Page one explains artificial intelligence.",
        page_number=1,
    )
    second_unit = DocumentUnit(
        document_id=document.id,
        sequence_index=1,
        text_content="Page two explains machine learning.",
        page_number=2,
    )
    candidate = {
        "id": "pdf_outline",
        "source": "pdf_outline",
        "status": "available",
        "sections": [
            {
                "temp_id": "section-1",
                "title": "Introduction",
                "level": 1,
                "parent_temp_id": None,
                "start_page": 1,
                "end_page": 2,
                "order_index": 0,
            }
        ],
    }

    with session_factory() as session:
        DocumentRepository(session).save(document)
        DocumentUnitRepository(session).save(first_unit)
        DocumentUnitRepository(session).save(second_unit)
        result = OutlineConfirmationService(
            section_repository=SectionRepository(session),
            document_unit_repository=DocumentUnitRepository(session),
            chunk_repository=ChunkRepository(session),
            chunk_size=1200,
        ).confirm(document=document, candidate=candidate)
        session.commit()

        section = result["sections"][0]
        chunk_ids = [chunk.id for chunk in result["chunks"]]
        persisted_section = SectionRepository(session).get_by_id(section.id)
        persisted_chunks = [
            ChunkRepository(session).get_by_id(chunk_id)
            for chunk_id in chunk_ids
        ]
        section_unit_rows = session.connection().exec_driver_sql(
            """
            SELECT section_id, document_unit_id, order_index
            FROM section_unit_links
            WHERE section_id = ?
            ORDER BY order_index
            """,
            (section.id,),
        ).all()
        chunk_section_rows = session.connection().exec_driver_sql(
            """
            SELECT chunk_id, section_id
            FROM chunk_section_links
            WHERE section_id = ?
            ORDER BY chunk_id
            """,
            (section.id,),
        ).all()

    assert section_unit_rows == [
        (section.id, first_unit.id, 0),
        (section.id, second_unit.id, 1),
    ]
    assert chunk_section_rows == sorted((chunk_id, section.id) for chunk_id in chunk_ids)
    assert "document_unit_ids" not in (persisted_section.metadata_json or {})
    assert "section_unit_links_status" not in (persisted_section.metadata_json or {})
    assert all("section_ids" not in (chunk.metadata_json or {}) for chunk in persisted_chunks)


def test_replacing_outline_removes_section_and_chunk_relationship_links(
    session_factory,
):
    document = DocumentRecord(
        workspace_id="workspace_1",
        title="Intro IA",
        original_filename="intro.pdf",
        file_type=DocumentFileType.PDF,
        file_path="data/uploads/intro.pdf",
        page_count=1,
    )
    unit = DocumentUnit(
        document_id=document.id,
        sequence_index=0,
        text_content="A short page about AI.",
        page_number=1,
    )
    candidate = {
        "id": "pdf_outline",
        "source": "pdf_outline",
        "status": "available",
        "sections": [
            {
                "temp_id": "section-1",
                "title": "Introduction",
                "level": 1,
                "parent_temp_id": None,
                "start_page": 1,
                "end_page": 1,
                "order_index": 0,
            }
        ],
    }

    with session_factory() as session:
        DocumentRepository(session).save(document)
        DocumentUnitRepository(session).save(unit)
        OutlineConfirmationService(
            section_repository=SectionRepository(session),
            document_unit_repository=DocumentUnitRepository(session),
            chunk_repository=ChunkRepository(session),
            chunk_size=1200,
        ).confirm(document=document, candidate=candidate)
        session.commit()

        lifecycle = DocumentLifecycleService(session)
        lifecycle.replace_outline_data(document.id)
        session.commit()

        section_unit_count = session.connection().exec_driver_sql(
            "SELECT COUNT(*) FROM section_unit_links"
        ).scalar_one()
        chunk_section_count = session.connection().exec_driver_sql(
            "SELECT COUNT(*) FROM chunk_section_links"
        ).scalar_one()

    assert section_unit_count == 0
    assert chunk_section_count == 0
