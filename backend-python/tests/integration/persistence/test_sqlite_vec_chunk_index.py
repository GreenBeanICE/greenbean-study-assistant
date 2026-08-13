"""sqlite-vec Chunk 向量索引持久化测试。"""

import pytest

sqlite_vec = pytest.importorskip("sqlite_vec")

from app.db.init_db import initialize_database, load_sqlite_vec_extension
from app.db.orm import create_database_engine, create_session_factory
from app.entities import Chunk, DocumentRecord, DocumentUnit, Section
from app.enums import DocumentFileType
from app.rag.retriever import SQLiteVecRetriever
from app.rag.vector_index_builder import SQLiteVecIndexBuilder
from app.repositories.chunk_repository import ChunkRepository
from app.repositories.document_repository import DocumentRepository
from app.repositories.document_unit_repository import DocumentUnitRepository
from app.repositories.relationship_repository import ChunkSectionLinkRepository
from app.repositories.section_repository import SectionRepository


@pytest.fixture
def session_factory(tmp_path):
    result = initialize_database(
        data_dir=tmp_path / "data",
        sqlite_vec_loader=load_sqlite_vec_extension,
        embedding_dimension=2,
    )
    engine = create_database_engine(
        result.database_path,
        sqlite_vec_loader=load_sqlite_vec_extension,
    )
    yield create_session_factory(engine)
    engine.dispose()


def _document() -> DocumentRecord:
    return DocumentRecord(
        workspace_id="workspace-1",
        title="Embedding Test",
        original_filename="embedding.pdf",
        file_type=DocumentFileType.PDF,
        file_path="data/uploads/embedding.pdf",
        page_count=1,
    )


def _save_source(session) -> tuple[Chunk, Chunk]:
    document = _document()
    unit = DocumentUnit(
        document_id=document.id,
        sequence_index=0,
        page_number=1,
        text_content="苹果 香蕉 法语",
    )
    chunk_a = Chunk(
        document_unit_id=unit.id,
        sequence_index=0,
        text_content="苹果 香蕉",
        start_char=0,
        end_char=5,
        metadata_json={"page_number": 1},
    )
    chunk_b = Chunk(
        document_unit_id=unit.id,
        sequence_index=1,
        text_content="法国 高等教育",
        start_char=6,
        end_char=12,
        metadata_json={"page_number": 1},
    )

    DocumentRepository(session).save(document)
    DocumentUnitRepository(session).save(unit)
    ChunkRepository(session).save(chunk_a)
    ChunkRepository(session).save(chunk_b)
    return chunk_a, chunk_b


def test_sqlite_vec_index_stores_vectors_and_retrieves_nearest_chunk(session_factory):
    with session_factory() as session:
        chunk_a, chunk_b = _save_source(session)
        index_builder = SQLiteVecIndexBuilder(session=session, embedding_dimension=2)

        index_builder.upsert_chunk_embedding(
            chunk_id=chunk_a.id,
            vector=[1.0, 0.0],
            embedding_model="test-embedding",
        )
        index_builder.upsert_chunk_embedding(
            chunk_id=chunk_b.id,
            vector=[0.0, 1.0],
            embedding_model="test-embedding",
        )
        session.commit()

    with session_factory() as session:
        retriever = SQLiteVecRetriever(session=session, embedding_dimension=2)

        results = retriever.search(query_vector=[0.95, 0.05], top_k=1)

    assert len(results) == 1
    assert results[0].chunk_id == chunk_a.id
    assert results[0].document_unit_id == chunk_a.document_unit_id
    assert results[0].text_content == "苹果 香蕉"
    assert results[0].page_number == 1
    assert results[0].distance >= 0


def _save_scoped_index(session) -> dict[str, Chunk | Section]:
    sources = [
        ("document-a", "workspace-1", "unit-a", "chunk-target", [0.0, 1.0]),
        ("document-a", "workspace-1", "unit-a", "chunk-unlinked", [0.8, 0.2]),
        ("document-b", "workspace-1", "unit-b", "chunk-workspace", [0.9, 0.1]),
        ("document-c", "workspace-2", "unit-c", "chunk-outside", [1.0, 0.0]),
    ]
    documents: dict[str, DocumentRecord] = {}
    units: dict[str, DocumentUnit] = {}
    chunks: dict[str, Chunk] = {}
    index_builder = SQLiteVecIndexBuilder(session=session, embedding_dimension=2)

    for document_id, workspace_id, unit_id, chunk_id, vector in sources:
        if document_id not in documents:
            documents[document_id] = DocumentRecord(
                id=document_id,
                workspace_id=workspace_id,
                title=document_id,
                original_filename=f"{document_id}.pdf",
                file_type=DocumentFileType.PDF,
                file_path=f"data/uploads/{document_id}.pdf",
                page_count=1,
            )
            DocumentRepository(session).save(documents[document_id])
        if unit_id not in units:
            units[unit_id] = DocumentUnit(
                id=unit_id,
                document_id=document_id,
                sequence_index=0,
                page_number=1,
                text_content=f"source for {document_id}",
            )
            DocumentUnitRepository(session).save(units[unit_id])
        sequence_index = sum(
            1 for chunk in chunks.values() if chunk.document_unit_id == unit_id
        )
        chunk = Chunk(
            id=chunk_id,
            document_unit_id=unit_id,
            sequence_index=sequence_index,
            text_content=f"content for {chunk_id}",
            start_char=sequence_index * 10,
            end_char=sequence_index * 10 + 8,
        )
        ChunkRepository(session).save(chunk)
        session.flush()
        index_builder.upsert_chunk_embedding(
            chunk_id=chunk.id,
            vector=vector,
            embedding_model="test-embedding",
        )
        chunks[chunk_id] = chunk

    section = Section(
        id="section-target",
        document_id="document-a",
        title="目标章节",
        level=1,
        order_index=0,
        start_page=1,
        end_page=1,
    )
    SectionRepository(session).save(section)
    session.flush()
    ChunkSectionLinkRepository(session).save_link(
        chunk_id="chunk-target",
        section_id=section.id,
    )
    session.commit()
    return {**chunks, "section": section}


def test_sqlite_vec_retriever_filters_results_by_workspace(session_factory):
    with session_factory() as session:
        _save_scoped_index(session)

    with session_factory() as session:
        results = SQLiteVecRetriever(session=session, embedding_dimension=2).search(
            query_vector=[1.0, 0.0],
            top_k=2,
            workspace_id="workspace-1",
        )

    assert [result.chunk_id for result in results] == [
        "chunk-workspace",
        "chunk-unlinked",
    ]


def test_sqlite_vec_retriever_filters_before_top_k_by_document(session_factory):
    with session_factory() as session:
        _save_scoped_index(session)

    with session_factory() as session:
        results = SQLiteVecRetriever(session=session, embedding_dimension=2).search(
            query_vector=[1.0, 0.0],
            top_k=2,
            workspace_id="workspace-1",
            document_id="document-a",
        )

    assert [result.chunk_id for result in results] == [
        "chunk-unlinked",
        "chunk-target",
    ]


def test_sqlite_vec_retriever_filters_before_top_k_by_section(session_factory):
    with session_factory() as session:
        _save_scoped_index(session)

    with session_factory() as session:
        results = SQLiteVecRetriever(session=session, embedding_dimension=2).search(
            query_vector=[1.0, 0.0],
            top_k=1,
            workspace_id="workspace-1",
            document_id="document-a",
            section_id="section-target",
        )

    assert [result.chunk_id for result in results] == ["chunk-target"]
