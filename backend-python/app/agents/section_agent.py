"""
章节结构生成 Agent，用于将文档全文解析为层级章节树。
"""
import json
from typing import Any

from app.prompts.section_prompts import SECTION_SYSTEM_PROMPT, SECTION_USER_PROMPT_TPL
from app.providers.registry import ProviderRegistry


class SectionAgent:
    async def generate_sections(self, document_context: str) -> list[dict[str, Any]]:
        """
        调用 AI 从文档全文生成层级章节树。

        :param document_context: 文档全文上下文
        :return: 章节树列表（层级 JSON 数组）
        """
        try:
            provider = ProviderRegistry.get_active()
            response = await provider.chat_completion(
                messages=[
                    {"role": "system", "content": SECTION_SYSTEM_PROMPT},
                    {
                        "role": "user",
                        "content": SECTION_USER_PROMPT_TPL.format(
                            document_context=document_context
                        ),
                    },
                ],
                temperature=0.2,
                response_format={"type": "json_object"},
            )
            raw_content = response.content
            # 尝试解析直接返回的 JSON 对象或数组
            parsed = json.loads(raw_content)
            # API 可能返回 {"sections": [...]} 或直接返回 [...]
            if isinstance(parsed, dict):
                sections = parsed.get("sections", [])
                # 兜底：如果没有 sections key，尝试取第一个数组值
                if not sections:
                    for v in parsed.values():
                        if isinstance(v, list):
                            sections = v
                            break
            else:
                sections = parsed

            return sections

        except json.JSONDecodeError as e:
            print(f"解析 JSON 失败, 大模型返回的原始内容为: {raw_content}")
            raise RuntimeError("大模型生成的章节结构格式不正确，请重试。") from e
        except Exception as e:
            print(f"生成章节结构时发生错误: {e}")
            raise e