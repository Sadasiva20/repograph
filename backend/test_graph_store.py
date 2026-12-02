
from app.services.python_scanner import PythonScanner
from app.services.graph_store import RelateGraphStore


scanner = PythonScanner("../samples/sample_app")
result = scanner.scan()

store = RelateGraphStore()
store.save_scan(result)
