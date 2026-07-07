from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.db.models import (
    AnalysisResultModel,
    ChatMessageModel,
    ChatSessionModel,
    ChunkModel,
    ChunkSectionLinkModel,
    DocumentRecordModel,
    DocumentUnitModel,
    EmbeddingVectorModel,
    SectionUnitLinkModel,
    SectionModel,
)


class DocumentLifecycleService:
    """清理文档生命周期中可重新生成的数据。"""

    def __init__(self, session: Session) -> None:
        self.session = session

    def replace_outline_data(self, document_id: str) -> None:
        """删除当前文档旧大纲及由旧大纲派生的数据，保留原始文档和 DocumentUnit。"""
        section_ids = self._section_ids(document_id)
        document_unit_ids = self._document_unit_ids(document_id)
        chunk_ids = self._chunk_ids(document_unit_ids)
        self._delete_relationship_links(section_ids=section_ids, chunk_ids=chunk_ids)
        self._delete_chunk_index_entries(chunk_ids)
        if chunk_ids:
            self.session.execute(
                delete(EmbeddingVectorModel).where(EmbeddingVectorModel.chunk_id.in_(chunk_ids))
            )
            self.session.execute(delete(ChunkModel).where(ChunkModel.id.in_(chunk_ids)))
        if section_ids:
            self.session.execute(
                delete(AnalysisResultModel).where(AnalysisResultModel.section_id.in_(section_ids))
            )
        self.session.execute(delete(SectionModel).where(SectionModel.document_id == document_id))

    def delete_document(self, document_id: str) -> bool:
        """删除当前文档及其关联数据。"""
        if self.session.get(DocumentRecordModel, document_id) is None:
            return False
        self.replace_outline_data(document_id)
        self.session.execute(
            delete(AnalysisResultModel).where(AnalysisResultModel.document_id == document_id)
        )
        session_ids = self._chat_session_ids(document_id)
        if session_ids:
            self.session.execute(
                delete(ChatMessageModel).where(ChatMessageModel.session_id.in_(session_ids))
            )
            self.session.execute(delete(ChatSessionModel).where(ChatSessionModel.id.in_(session_ids)))
        self.session.execute(delete(DocumentUnitModel).where(DocumentUnitModel.document_id == document_id))
        self.session.execute(delete(DocumentRecordModel).where(DocumentRecordModel.id == document_id))
        return True

    def _delete_relationship_links(
        self,
        *,
        section_ids: list[str],
        chunk_ids: list[str],
    ) -> None:
        if chunk_ids:
            self.session.execute(
                delete(ChunkSectionLinkModel).where(
                    ChunkSectionLinkModel.chunk_id.in_(chunk_ids)
                )
            )
        if section_ids:
            self.session.execute(
                delete(ChunkSectionLinkModel).where(
                    ChunkSectionLinkModel.section_id.in_(section_ids)
                )
            )
            self.session.execute(
                delete(SectionUnitLinkModel).where(
                    SectionUnitLinkModel.section_id.in_(section_ids)
                )
            )

    def _document_unit_ids(self, document_id: str) -> list[str]:
        return list(
            self.session.execute(
                select(DocumentUnitModel.id).where(DocumentUnitModel.document_id == document_id)
            ).scalars()
        )

    def _section_ids(self, document_id: str) -> list[str]:
        return list(
            self.session.execute(
                select(SectionModel.id).where(SectionModel.document_id == document_id)
            ).scalars()
        )

    def _chunk_ids(self, document_unit_ids: list[str]) -> list[str]:
        if not document_unit_ids:
            return []
        return list(
            self.session.execute(
                select(ChunkModel.id).where(ChunkModel.document_unit_id.in_(document_unit_ids))
            ).scalars()
        )

    def _chat_session_ids(self, document_id: str) -> list[str]:
        return list(
            self.session.execute(
                select(ChatSessionModel.id).where(ChatSessionModel.document_id == document_id)
            ).scalars()
        )

    def _delete_chunk_index_entries(self, chunk_ids: list[str]) -> None:
        if not chunk_ids:
            return
        placeholders = ",".join("?" for _ in chunk_ids)
        connection = self.session.connection()
        rowids = [
            int(row[0])
            for row in connection.exec_driver_sql(
                f"SELECT rowid FROM chunk_embedding_index_entries WHERE chunk_id IN ({placeholders})",
                tuple(chunk_ids),
            )
        ]
        if rowids:
            rowid_placeholders = ",".join("?" for _ in rowids)
            connection.exec_driver_sql(
                f"DELETE FROM chunk_embedding_vec WHERE rowid IN ({rowid_placeholders})",
                tuple(rowids),
            )
        connection.exec_driver_sql(
            f"DELETE FROM chunk_embedding_index_entries WHERE chunk_id IN ({placeholders})",
            tuple(chunk_ids),
        )
