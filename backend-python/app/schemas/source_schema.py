from pydantic import BaseModel, Field, model_validator


class SourceLocatorCitationRequest(BaseModel):
    id: str
    document_unit_id: str
    chunk_id: str | None = None
    source_text: str
    start_char: int = Field(..., ge=0)
    end_char: int = Field(..., ge=0)

    @model_validator(mode="after")
    def validate_range(self) -> "SourceLocatorCitationRequest":
        if self.end_char < self.start_char:
            raise ValueError("end_char must be greater than or equal to start_char")
        return self


class SourceLocatorResolveRequest(BaseModel):
    citations: list[SourceLocatorCitationRequest] = Field(default_factory=list)
