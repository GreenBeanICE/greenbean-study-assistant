from datetime import datetime, timezone
from uuid import NAMESPACE_URL, uuid5

from sqlalchemy import select
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.orm import Session

from app.db.models import ChunkSectionLinkModel, DocumentUnitModel, SectionUnitLinkModel
from app.entities import DocumentUnit
from app.repositories.sqlite_helpers import datetime_value, json_object


class SectionUnitLinkRepository:
    def __init__(self, session: Session) -> None:
        self.session = session

    def save_link(
        self,
        *,
        section_id: str,
        document_unit_id: str,
        order_index: int,
    ) -> str:
        self.session.flush()
        link_id = _stable_id("section_unit_link", section_id, document_unit_id)
        table = SectionUnitLinkModel.__table__
        statement = insert(table).values(
            id=link_id,
            section_id=section_id,
            document_unit_id=document_unit_id,
            order_index=order_index,
            created_at=datetime_value(datetime.now(timezone.utc)),
        )
        statement = statement.on_conflict_do_update(
            index_elements=[table.c.section_id, table.c.document_unit_id],
            set_={"order_index": statement.excluded.order_index},
        )
        self.session.execute(statement)
        return link_id

    def list_document_units_by_section(self, section_id: str) -> list[DocumentUnit]:
        rows = (
            self.session.execute(
                select(DocumentUnitModel)
                .join(
                    SectionUnitLinkModel,
                    SectionUnitLinkModel.document_unit_id == DocumentUnitModel.id,
                )
                .where(SectionUnitLinkModel.section_id == section_id)
                .order_by(SectionUnitLinkModel.order_index)
            )
            .scalars()
            .all()
        )
        return [_document_unit_model_to_entity(model) for model in rows]


class ChunkSectionLinkRepository:
    def __init__(self, session: Session) -> None:
        self.session = session

    def save_link(self, *, chunk_id: str, section_id: str) -> str:
        self.session.flush()
        link_id = _stable_id("chunk_section_link", chunk_id, section_id)
        table = ChunkSectionLinkModel.__table__
        statement = insert(table).values(
            id=link_id,
            chunk_id=chunk_id,
            section_id=section_id,
            created_at=datetime_value(datetime.now(timezone.utc)),
        )
        statement = statement.on_conflict_do_nothing(
            index_elements=[table.c.chunk_id, table.c.section_id],
        )
        self.session.execute(statement)
        return link_id


def _stable_id(*parts: str) -> str:
    return str(uuid5(NAMESPACE_URL, ":".join(parts)))


def _document_unit_model_to_entity(model: DocumentUnitModel) -> DocumentUnit:
    return DocumentUnit(
        id=model.id,
        document_id=model.document_id,
        sequence_index=model.sequence_index,
        text_content=model.text_content,
        page_number=model.page_number,
        start_char=model.start_char,
        end_char=model.end_char,
        token_count=model.token_count,
        metadata_json=json_object(model.metadata_json),
        raw_content_json=json_object(model.raw_content_json),
        parser_name=model.parser_name,
        parser_version=model.parser_version,
        external_id=model.external_id,
        created_at=model.created_at,
    )
