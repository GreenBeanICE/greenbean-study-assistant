"""
章节服务，用于生成和查询章节结构（Phase 1 内存模式）。
"""
from typing import Any

from app.agents.section_agent import SectionAgent
from app.services.analysis_service import process_and_save_analysis
from app.schemas.section_schema import SectionNodeSchema


# 内存存储：document_id -> 章节树
_section_store: dict[str, list[dict[str, Any]]] = {}

# 内存存储：document_id -> 文档单元列表（供章节内容查找）
_document_unit_store: dict[str, list[dict[str, Any]]] = {}


class SectionService:
    """章节服务，Phase 1 为纯内存模式。"""

    def __init__(self):
        self.section_agent = SectionAgent()

    async def generate_sections(
        self,
        document_id: str,
        document_context: str,
    ) -> list[dict[str, Any]]:
        """
        调用 Agent 生成章节树，存入内存。

        :param document_id: 文档 ID
        :param document_context: 文档全文上下文
        :return: 章节树列表
        """
        sections = await self.section_agent.generate_sections(document_context)
        _section_store[document_id] = sections
        return sections

    def get_sections(self, document_id: str) -> list[dict[str, Any]]:
        """
        获取已生成的章节树。

        :param document_id: 文档 ID
        :return: 章节树列表，若不存在则返回空列表
        """
        return _section_store.get(document_id, [])

    def store_document_units(self, document_id: str, units: list[dict[str, Any]]):
        """
        存储文档单元，供后续章节内容查找。

        :param document_id: 文档 ID
        :param units: 文档单元列表
        """
        _document_unit_store[document_id] = units

    def get_section_context(
        self,
        document_id: str,
        section_title: str,
    ) -> str:
        """
        根据章节标题从文档单元中匹配相关内容。

        :param document_id: 文档 ID
        :param section_title: 章节标题
        :return: 匹配的文本内容
        """
        units = _document_unit_store.get(document_id, [])
        if not units:
            return ""

        # 尝试按页返回全部内容（简化策略）
        page_texts = []
        for unit in units:
            text = unit.get("text_content", "")
            if text.strip():
                page_texts.append(text)

        return "\n\n".join(page_texts)

    async def analyze_section(
        self,
        document_id: str,
        section_id: str,
        section_title: str,
        section_context: str,
    ) -> dict[str, Any]:
        """
        对指定章节生成 AI 分析。

        :param document_id: 文档 ID
        :param section_id: 章节 ID
        :param section_title: 章节标题
        :param section_context: 章节内容
        :return: 分析结果字典
        """
        result = await process_and_save_analysis(
            document_id=document_id,
            section_id=section_id,
            document_context=section_context,
        )
        return {
            "section_id": section_id,
            "document_id": document_id,
            "content_markdown": result.content_markdown,
            "content_json": result.content_json,
            "analysis_type": "section",
            "model_name": result.model_name,
            "created_at": result.created_at.isoformat(),
        }