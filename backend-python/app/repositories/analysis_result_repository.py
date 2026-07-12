from sqlalchemy import select
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.orm import Session

from app.db.models import AnalysisResultModel
from app.entities import AnalysisResult
from app.enums.analysis_type import AnalysisType
from app.repositories.sqlite_helpers import datetime_value, enum_value, json_object, json_value


class AnalysisResultRepository:
    def __init__(self, session: Session) -> None:
        self.session = session

    def save(self, result: AnalysisResult) -> AnalysisResult:
        if result.section_id is not None:
            return self._upsert_section_analysis(result)
        return self._save_by_id(result)

    def _save_by_id(self, result: AnalysisResult) -> AnalysisResult:
        model = self.session.get(AnalysisResultModel, result.id)
        if model is None:
            model = AnalysisResultModel(id=result.id, created_at=datetime_value(result.created_at))
            self.session.add(model)
        model.document_id = result.document_id
        model.section_id = result.section_id
        model.analysis_type = enum_value(result.analysis_type)
        model.language = result.language
        model.content_markdown = result.content_markdown
        model.content_json = json_value(result.content_json)
        model.model_name = result.model_name
        model.prompt_version = result.prompt_version
        model.updated_at = datetime_value(result.updated_at)
        return self._to_entity(model)

    def _upsert_section_analysis(self, result: AnalysisResult) -> AnalysisResult:
        self.session.flush()
        table = AnalysisResultModel.__table__
        statement = insert(table).values(
            id=result.id,
            document_id=result.document_id,
            section_id=result.section_id,
            analysis_type=enum_value(result.analysis_type),
            language=result.language,
            content_markdown=result.content_markdown,
            content_json=json_value(result.content_json),
            model_name=result.model_name,
            prompt_version=result.prompt_version,
            created_at=datetime_value(result.created_at),
            updated_at=datetime_value(result.updated_at),
        )
        statement = statement.on_conflict_do_update(
            index_elements=[
                table.c.document_id,
                table.c.section_id,
                table.c.analysis_type,
                table.c.language,
            ],
            set_={
                "content_markdown": statement.excluded.content_markdown,
                "content_json": statement.excluded.content_json,
                "model_name": statement.excluded.model_name,
                "prompt_version": statement.excluded.prompt_version,
                "updated_at": statement.excluded.updated_at,
            },
        )
        self.session.execute(statement)
        self.session.flush()
        model = self._get_current_section_analysis(result)
        assert model is not None
        return self._to_entity(model)

    def get_by_id(self, result_id: str) -> AnalysisResult | None:
        model = self.session.get(AnalysisResultModel, result_id)
        if model is None:
            return None
        return self._to_entity(model)

    def list_section_analyses_by_document(
        self,
        document_id: str,
        *,
        language: str,
    ) -> list[AnalysisResult]:
        statement = (
            select(AnalysisResultModel)
            .where(
                AnalysisResultModel.document_id == document_id,
                AnalysisResultModel.section_id.is_not(None),
                AnalysisResultModel.analysis_type == enum_value(AnalysisType.SECTION),
                AnalysisResultModel.language == language,
            )
            .order_by(AnalysisResultModel.updated_at, AnalysisResultModel.id)
        )
        return [self._to_entity(model) for model in self.session.scalars(statement)]

    def _get_current_section_analysis(
        self,
        result: AnalysisResult,
    ) -> AnalysisResultModel | None:
        if result.section_id is None:
            return None
        statement = (
            select(AnalysisResultModel)
            .where(
                AnalysisResultModel.document_id == result.document_id,
                AnalysisResultModel.section_id == result.section_id,
                AnalysisResultModel.analysis_type == enum_value(result.analysis_type),
                AnalysisResultModel.language == result.language,
            )
            .limit(1)
        )
        return self.session.scalars(statement).first()

    @staticmethod
    def _to_entity(model: AnalysisResultModel) -> AnalysisResult:
        return AnalysisResult(
            id=model.id,
            document_id=model.document_id,
            section_id=model.section_id,
            analysis_type=model.analysis_type,
            language=model.language,
            content_markdown=model.content_markdown,
            content_json=json_object(model.content_json),
            model_name=model.model_name,
            prompt_version=model.prompt_version,
            created_at=model.created_at,
            updated_at=model.updated_at,
        )
