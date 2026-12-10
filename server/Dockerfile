FROM python:3.12-slim
RUN pip install --no-cache-dir uv==0.13.1
WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 VIRTUAL_ENV=/app/.venv PATH="/app/.venv/bin:$PATH"
COPY pyproject.toml uv.lock .python-version ./
RUN uv sync --frozen --no-dev
COPY . .
CMD ["sh", "-c", "exec uvicorn app.main:create_app --factory --host 0.0.0.0 --port ${PORT:-8000}"]
