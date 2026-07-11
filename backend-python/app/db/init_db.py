from contextlib import closing
from dataclasses import dataclass
from pathlib import Path
import sqlite3
from typing import Callable

from app.config.settings import get_default_database_path


SQLiteVecLoader = Callable[[sqlite3.Connection], None]


class SQLiteVecInitializationError(RuntimeError):
    """Raised when sqlite-vec cannot be loaded or checked."""


@dataclass(frozen=True)
class DatabaseInitializationResult:
    database_path: Path
    persistence_ready: bool
    sqlite_vec_version: str


def load_sqlite_vec_extension(connection: sqlite3.Connection) -> None:
    try:
        import sqlite_vec
    except ModuleNotFoundError as exc:
        raise SQLiteVecInitializationError("sqlite-vec Python package is not installed") from exc

    connection.enable_load_extension(True)
    try:
        sqlite_vec.load(connection)
    finally:
        connection.enable_load_extension(False)


def initialize_database(
    *,
    data_dir: str | Path | None = None,
    database_name: str = "greenbean-study-assistant.sqlite3",
    database_path: str | Path | None = None,
    sqlite_vec_loader: SQLiteVecLoader = load_sqlite_vec_extension,
    embedding_dimension: int,
) -> DatabaseInitializationResult:
    if database_path is None:
        data_path = Path(data_dir) if data_dir is not None else get_default_database_path().parent
        data_path.mkdir(parents=True, exist_ok=True)
        resolved_database_path = data_path / database_name
    else:
        resolved_database_path = Path(database_path)
        resolved_database_path.parent.mkdir(parents=True, exist_ok=True)

    try:
        with closing(sqlite3.connect(resolved_database_path)) as connection:
            connection.execute("PRAGMA foreign_keys = ON")
            sqlite_vec_loader(connection)
            sqlite_vec_version = _check_sqlite_vec(connection)
            _create_schema(connection, embedding_dimension)
            connection.commit()
    except SQLiteVecInitializationError:
        raise
    except Exception as exc:
        raise SQLiteVecInitializationError(f"sqlite-vec initialization failed: {exc}") from exc

    return DatabaseInitializationResult(
        database_path=resolved_database_path,
        persistence_ready=True,
        sqlite_vec_version=sqlite_vec_version,
    )


def _check_sqlite_vec(connection: sqlite3.Connection) -> str:
    try:
        row = connection.execute("SELECT vec_version()").fetchone()
    except sqlite3.Error as exc:
        raise SQLiteVecInitializationError(f"sqlite-vec health check failed: {exc}") from exc

    if row is None or not row[0]:
        raise SQLiteVecInitializationError("sqlite-vec health check failed: vec_version() returned no version")
    return str(row[0])


def _create_schema(connection: sqlite3.Connection, embedding_dimension: int) -> None:
    if embedding_dimension <= 0:
        raise SQLiteVecInitializationError("embedding_dimension must be greater than 0")

    connection.executescript(
        """
        CREATE TABLE IF NOT EXISTS document_records (
            id TEXT PRIMARY KEY,
            workspace_id TEXT NOT NULL,
            title TEXT NOT NULL,
            original_filename TEXT NOT NULL,
            file_type TEXT NOT NULL,
            file_path TEXT NOT NULL,
            file_hash TEXT,
            status TEXT NOT NULL,
            page_count INTEGER,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS document_units (
            id TEXT PRIMARY KEY,
            document_id TEXT NOT NULL,
            sequence_index INTEGER NOT NULL,
            text_content TEXT NOT NULL,
            page_number INTEGER,
            start_char INTEGER,
            end_char INTEGER,
            token_count INTEGER,
            metadata_json TEXT,
            raw_content_json TEXT,
            parser_name TEXT,
            parser_version TEXT,
            external_id TEXT,
            created_at TEXT NOT NULL,
            FOREIGN KEY (document_id) REFERENCES document_records(id),
            UNIQUE (document_id, sequence_index)
        );

        CREATE TABLE IF NOT EXISTS sections (
            id TEXT PRIMARY KEY,
            document_id TEXT NOT NULL,
            parent_section_id TEXT,
            title TEXT NOT NULL,
            level INTEGER NOT NULL,
            order_index INTEGER NOT NULL,
            start_page INTEGER,
            end_page INTEGER,
            summary TEXT,
            metadata_json TEXT,
            parser_name TEXT,
            parser_version TEXT,
            external_id TEXT,
            created_at TEXT NOT NULL,
            FOREIGN KEY (document_id) REFERENCES document_records(id),
            FOREIGN KEY (parent_section_id) REFERENCES sections(id)
        );

        CREATE TABLE IF NOT EXISTS chunks (
            id TEXT PRIMARY KEY,
            document_unit_id TEXT NOT NULL,
            sequence_index INTEGER NOT NULL,
            text_content TEXT NOT NULL,
            start_char INTEGER,
            end_char INTEGER,
            token_count INTEGER,
            metadata_json TEXT,
            chunker_name TEXT,
            chunker_version TEXT,
            embedding_model TEXT,
            embedding_dimension INTEGER,
            embedding_created_at TEXT,
            created_at TEXT NOT NULL,
            FOREIGN KEY (document_unit_id) REFERENCES document_units(id),
            UNIQUE (document_unit_id, sequence_index)
        );

        CREATE TABLE IF NOT EXISTS section_unit_links (
            id TEXT PRIMARY KEY,
            section_id TEXT NOT NULL,
            document_unit_id TEXT NOT NULL,
            order_index INTEGER NOT NULL,
            created_at TEXT NOT NULL,
            FOREIGN KEY (section_id) REFERENCES sections(id),
            FOREIGN KEY (document_unit_id) REFERENCES document_units(id),
            UNIQUE (section_id, document_unit_id),
            UNIQUE (section_id, order_index)
        );

        CREATE TABLE IF NOT EXISTS chunk_section_links (
            id TEXT PRIMARY KEY,
            chunk_id TEXT NOT NULL,
            section_id TEXT NOT NULL,
            created_at TEXT NOT NULL,
            FOREIGN KEY (chunk_id) REFERENCES chunks(id),
            FOREIGN KEY (section_id) REFERENCES sections(id),
            UNIQUE (chunk_id, section_id)
        );

        CREATE TABLE IF NOT EXISTS analysis_results (
            id TEXT PRIMARY KEY,
            document_id TEXT NOT NULL,
            section_id TEXT,
            analysis_type TEXT NOT NULL,
            language TEXT NOT NULL,
            content_markdown TEXT NOT NULL,
            content_json TEXT,
            model_name TEXT,
            prompt_version TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY (document_id) REFERENCES document_records(id),
            FOREIGN KEY (section_id) REFERENCES sections(id),
            UNIQUE (document_id, section_id, analysis_type, language)
        );

        CREATE TABLE IF NOT EXISTS chat_sessions (
            id TEXT PRIMARY KEY,
            workspace_id TEXT NOT NULL,
            document_id TEXT,
            title TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY (document_id) REFERENCES document_records(id)
        );

        CREATE TABLE IF NOT EXISTS chat_messages (
            id TEXT PRIMARY KEY,
            session_id TEXT NOT NULL,
            role TEXT NOT NULL,
            content TEXT NOT NULL,
            source_context_json TEXT,
            created_at TEXT NOT NULL,
            FOREIGN KEY (session_id) REFERENCES chat_sessions(id)
        );

        CREATE TABLE IF NOT EXISTS embedding_vectors (
            id TEXT PRIMARY KEY,
            chunk_id TEXT NOT NULL UNIQUE,
            embedding_model TEXT NOT NULL,
            vector_dimension INTEGER NOT NULL,
            vector_json TEXT NOT NULL,
            created_at TEXT NOT NULL,
            FOREIGN KEY (chunk_id) REFERENCES chunks(id)
        );

        CREATE TABLE IF NOT EXISTS chunk_embedding_index_entries (
            rowid INTEGER PRIMARY KEY AUTOINCREMENT,
            chunk_id TEXT NOT NULL UNIQUE,
            embedding_model TEXT NOT NULL,
            vector_dimension INTEGER NOT NULL,
            created_at TEXT NOT NULL,
            FOREIGN KEY (chunk_id) REFERENCES chunks(id)
        );

        CREATE TABLE IF NOT EXISTS provider_configs (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL UNIQUE,
            api_mode TEXT NOT NULL,
            api_key TEXT NOT NULL,
            api_host TEXT NOT NULL,
            api_path TEXT NOT NULL,
            model_id TEXT NOT NULL,
            display_name TEXT NOT NULL,
            context_window INTEGER NOT NULL,
            max_output_tokens INTEGER NOT NULL,
            is_active INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS app_metadata (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        """
    )
    connection.execute(
        """
        INSERT INTO app_metadata(key, value)
        VALUES('embedding_dimension', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
        """,
        (str(embedding_dimension),),
    )
    _create_chunk_embedding_vec_table(connection, embedding_dimension)


def _create_chunk_embedding_vec_table(
    connection: sqlite3.Connection,
    embedding_dimension: int,
) -> None:
    try:
        connection.execute(
            f"""
            CREATE VIRTUAL TABLE IF NOT EXISTS chunk_embedding_vec
            USING vec0(embedding float[{embedding_dimension}])
            """
        )
    except sqlite3.OperationalError as exc:
        if "no such module: vec0" not in str(exc):
            raise
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS chunk_embedding_vec (
                rowid INTEGER PRIMARY KEY,
                embedding BLOB NOT NULL
            )
            """
        )
