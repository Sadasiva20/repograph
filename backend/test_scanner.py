
from pprint import pprint

from app.services.python_scanner import PythonScanner


scanner = PythonScanner("../samples/sample_app")

result = scanner.scan()

print("\n===== REPOSITORY ANALYSIS =====")
print("Repository:", result["repository"])

print("\n===== FILES =====")
pprint(result["files"])

print("\n===== CLASSES =====")
pprint(result["classes"])

print("\n===== FUNCTIONS =====")
pprint(result["functions"])

print("\n===== IMPORTS =====")
pprint(result["imports"])

print("\n===== FUNCTION CALLS =====")
pprint(result["calls"])
