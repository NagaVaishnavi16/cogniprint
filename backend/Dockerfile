FROM python:3.12-slim
WORKDIR /app
RUN pip install fastapi uvicorn[standard] --no-cache-dir
COPY . .
EXPOSE 8000
CMD ["uvicorn", "main_api:app", "--host", "0.0.0.0", "--port", "8000", "--reload"]
