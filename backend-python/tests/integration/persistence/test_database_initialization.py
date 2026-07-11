from contextlib import closing
import sqlite3
from types import SimpleNamespace
import sys

import pytest

from app.db.init_db import (
    SQLiteVecInitializationError,
    initialize_database,
    load_sqlite_vec_extension,
)
from app.db.orm import create_database_engine, create_session_factory
from app.entities import DocumentRecord
from app.enums import DocumentFileType
from app.repositories.document_repository import DocumentRepository


def load_test_sqlite_vec(connection: sqlite3.Connection) -> None:
    connection.create_function("vec_version", 0, lambda: "test-sqlite-vec")


def fail_to_load_sqlite_vec(connection: sqlite3.Connection) -> None:
    raise RuntimeError("sqlite-vec extension missing")


class FakeSQLiteConnection:
    def __init__(self) -> None:
        self.loaded_by_sqlite_vec_sdk = False
        self.extension_states = []

    def enable_load_extension(self, enabled: bool) -> None:
        self.extension_states.append(enabled)


def test_default_sqlite_vec_loader_uses_sqlite_vec_python_sdk(monkeypatch):
    connection = FakeSQLiteConnection()

    def fake_load(received_connection: FakeSQLiteConnection) -> None:
        received_connection.loaded_by_sqlite_vec_sdk = True

    monkeypatch.setitem(sys.modules, "sqlite_vec", SimpleNamespace(load=fake_load))

    load_sqlite_vec_extension(connection)

    assert connection.loaded_by_sqlite_vec_sdk is True
    assert connection.extension_states == [True, False]


def test_first_start_creates_data_dir_and_sqlite_database(tmp_path):
    data_dir = tmp_path / "data"

    result = initialize_database(
        data_dir=data_dir,
        sqlite_vec_loader=load_test_sqlite_vec,
        embedding_dimension=8,
    )

    assert data_dir.exists()
    assert result.database_path.exists()
    assert result.database_path.parent == data_dir
    assert result.persistence_ready is True
    assert result.sqlite_vec_version == "test-sqlite-vec"


def test_repeated_start_keeps_database_initialization_idempotent(tmp_path):
    data_dir = tmp_path / "data"
    first_result = initialize_database(
        data_dir=data_dir,
        sqlite_vec_loader=load_test_sqlite_vec,
        embedding_dimension=8,
    )

    document = DocumentRecord(
        workspace_id="workspace_1",
        title="Syllabus",
        original_filename="syllabus.pdf",
        file_type=DocumentFileType.PDF,
        file_path="data/uploads/syllabus.pdf",
    )
    engine = create_database_engine(
        first_result.database_path,
        sqlite_vec_loader=load_test_sqlite_vec,
    )
    session_factory = create_session_factory(engine)
    with session_factory() as session:
        DocumentRepository(session).save(document)
        session.commit()
    engine.dispose()

    second_result = initialize_database(
        data_dir=data_dir,
        sqlite_vec_loader=load_test_sqlite_vec,
        embedding_dimension=8,
    )

    engine = create_database_engine(
        second_result.database_path,
        sqlite_vec_loader=load_test_sqlite_vec,
    )
    session_factory = create_session_factory(engine)
    with session_factory() as session:
        persisted = DocumentRepository(session).get_by_id(document.id)
    engine.dispose()

    assert second_result.persistence_ready is True
    assert persisted is not None
    assert persisted.id == document.id
    assert persisted.title == "Syllabus"


def test_successful_initialization_loads_sqlite_vec_and_creates_core_tables(tmp_path):
    result = initialize_database(
        data_dir=tmp_path / "data",
        sqlite_vec_loader=load_test_sqlite_vec,
        embedding_dimension=8,
    )

    with closing(sqlite3.connect(result.database_path)) as connection:
        table_names = {
            row[0]
            for row in connection.execute(
                "SELECT name FROM sqlite_master WHERE type IN ('table', 'virtual table')"
            ).fetchall()
        }

    assert result.sqlite_vec_version == "test-sqlite-vec"
    assert {
        "document_records",
        "document_units",
        "sections",
        "chunks",
        "analysis_results",
        "chat_sessions",
        "chat_messages",
        "embedding_vectors",
        "chunk_embedding_index_entries",
        "chunk_embedding_vec",
        "section_unit_links",
        "chunk_section_links",
    }.issubset(table_names)


def test_schema_creates_database_relationship_tables_with_constraints(tmp_path):
    result = initialize_database(
        data_dir=tmp_path / "data",
        sqlite_vec_loader=load_test_sqlite_vec,
        embedding_dimension=8,
    )

    with closing(sqlite3.connect(result.database_path)) as connection:
        section_unit_columns = {
            row[1]
            for row in connection.execute("PRAGMA table_info(section_unit_links)")
        }
        chunk_section_columns = {
            row[1]
            for row in connection.execute("PRAGMA table_info(chunk_section_links)")
        }
        section_unit_foreign_keys = {
            (row[3], row[2], row[4])
            for row in connection.execute("PRAGMA foreign_key_list(section_unit_links)")
        }
        chunk_section_foreign_keys = {
            (row[3], row[2], row[4])
            for row in connection.execute("PRAGMA foreign_key_list(chunk_section_links)")
        }
        section_unit_unique_indexes = [
            {
                column[2]
                for column in connection.execute(f"PRAGMA index_info({row[1]})")
            }
            for row in connection.execute("PRAGMA index_list(section_unit_links)")
            if row[2]
        ]
        chunk_section_unique_indexes = [
            {
                column[2]
                for column in connection.execute(f"PRAGMA index_info({row[1]})")
            }
            for row in connection.execute("PRAGMA index_list(chunk_section_links)")
            if row[2]
        ]

    assert {
        "id",
        "section_id",
        "document_unit_id",
        "order_index",
        "created_at",
    }.issubset(section_unit_columns)
    assert {"id", "chunk_id", "section_id", "created_at"}.issubset(
        chunk_section_columns
    )
    assert {
        ("section_id", "sections", "id"),
        ("document_unit_id", "document_units", "id"),
    }.issubset(section_unit_foreign_keys)
    assert {
        ("chunk_id", "chunks", "id"),
        ("section_id", "sections", "id"),
    }.issubset(chunk_section_foreign_keys)
    assert {"section_id", "document_unit_id"} in section_unit_unique_indexes
    assert {"section_id", "order_index"} in section_unit_unique_indexes
    assert {"chunk_id", "section_id"} in chunk_section_unique_indexes


def test_schema_creates_analysis_result_business_unique_constraint(tmp_path):
    result = initialize_database(
        data_dir=tmp_path / "data",
        sqlite_vec_loader=load_test_sqlite_vec,
        embedding_dimension=8,
    )

    with closing(sqlite3.connect(result.database_path)) as connection:
        analysis_unique_indexes = [
            {
                column[2]
                for column in connection.execute(f"PRAGMA index_info({row[1]})")
            }
            for row in connection.execute("PRAGMA index_list(analysis_results)")
            if row[2]
        ]

    assert {
        "document_id",
        "section_id",
        "analysis_type",
        "language",
    } in analysis_unique_indexes


def test_sqlite_vec_load_failure_fails_database_initialization(tmp_path):
    with pytest.raises(SQLiteVecInitializationError, match="sqlite-vec"):
        initialize_database(
            data_dir=tmp_path / "data",
            sqlite_vec_loader=fail_to_load_sqlite_vec,
            embedding_dimension=8,
        )


def test_sqlite_vec_health_check_failure_preserves_specific_error(tmp_path):
    with pytest.raises(SQLiteVecInitializationError, match="health check failed"):
        initialize_database(
            data_dir=tmp_path / "data",
            sqlite_vec_loader=lambda connection: None,
            embedding_dimension=8,
        )


def test_sqlite_vec_health_check_rejects_empty_version(tmp_path):
    def load_empty_version(connection: sqlite3.Connection) -> None:
        connection.create_function("vec_version", 0, lambda: None)

    with pytest.raises(SQLiteVecInitializationError, match="returned no version"):
        initialize_database(
            data_dir=tmp_path / "data",
            sqlite_vec_loader=load_empty_version,
            embedding_dimension=8,
        )

