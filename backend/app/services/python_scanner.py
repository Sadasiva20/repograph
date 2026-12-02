
import ast
from pathlib import Path
from typing import Any


class CallVisitor(ast.NodeVisitor):
    """Extract function calls and their enclosing caller."""

    def __init__(self, file_path: str, class_names: set[str]):
        self.file_path = file_path
        self.class_names = class_names
        self.calls: list[dict[str, Any]] = []
        self.current_function = None
        self.current_function_line = None

    def _visit_function(self, node):
        previous_function = self.current_function
        previous_line = self.current_function_line

        self.current_function = node.name
        self.current_function_line = node.lineno

        self.generic_visit(node)

        self.current_function = previous_function
        self.current_function_line = previous_line

    visit_FunctionDef = _visit_function
    visit_AsyncFunctionDef = _visit_function

    def visit_Call(self, node):
        call_name = self.get_call_name(node.func)

        if call_name and self.current_function:
            target_name = call_name.split(".")[-1]

            # Exclude class constructor calls.
            if target_name not in self.class_names:
                self.calls.append({
                    "file": self.file_path,
                    "caller_name": self.current_function,
                    "caller_line": self.current_function_line,
                    "function": call_name,
                    "target_name": target_name,
                    "line": node.lineno,
                })

        self.generic_visit(node)

    @staticmethod
    def get_call_name(node):
        if isinstance(node, ast.Name):
            return node.id

        if isinstance(node, ast.Attribute):
            parts = []
            current = node

            while isinstance(current, ast.Attribute):
                parts.append(current.attr)
                current = current.value

            if isinstance(current, ast.Name):
                parts.append(current.id)

            return ".".join(reversed(parts))

        return None


class PythonScanner:
    """Analyze Python repositories using the AST module."""

    EXCLUDED_DIRECTORIES = {
        ".venv",
        "venv",
        "__pycache__",
        ".git",
        "node_modules",
        "site-packages",
    }

    def __init__(self, repository_path: str):
        self.repository_path = Path(repository_path).resolve()

        if not self.repository_path.exists():
            raise FileNotFoundError(
                f"Repository not found: {self.repository_path}"
            )

        if not self.repository_path.is_dir():
            raise NotADirectoryError(
                f"Expected a directory: {self.repository_path}"
            )

        self.files = []
        self.classes = []
        self.functions = []
        self.imports = []
        self.calls = []

        self.module_to_file = {}

    def scan(self) -> dict[str, Any]:
        """Scan Python files and resolve local imports."""

        python_files = sorted(
            file_path
            for file_path in self.repository_path.rglob("*.py")
            if not any(
                part in self.EXCLUDED_DIRECTORIES
                for part in file_path.parts
            )
        )

        # Build module-to-file lookup before scanning imports.
        for file_path in python_files:
            relative_path = file_path.relative_to(
                self.repository_path
            )

            module_parts = list(relative_path.with_suffix("").parts)

            if module_parts[-1] == "__init__":
                module_parts.pop()

            if module_parts:
                module_name = ".".join(module_parts)
                self.module_to_file[module_name] = str(relative_path)

        for file_path in python_files:
            self._scan_file(file_path)

        return {
            "repository": self.repository_path.name,
            "files": self.files,
            "classes": self.classes,
            "functions": self.functions,
            "imports": self.imports,
            "calls": self.calls,
        }

    def _scan_file(self, file_path: Path):
        relative_path = str(
            file_path.relative_to(self.repository_path)
        )

        try:
            source = file_path.read_text(encoding="utf-8")
            tree = ast.parse(source, filename=relative_path)

        except (SyntaxError, UnicodeDecodeError, OSError) as error:
            print(f"Skipping {relative_path}: {error}")
            return

        self.files.append({
            "path": relative_path,
            "name": file_path.name,
            "language": "Python",
        })

        self._extract_entities(tree, relative_path)
        self._extract_imports(tree, relative_path)
        self._extract_calls(tree, relative_path)

    def _extract_entities(self, tree, file_path):
        for node in ast.walk(tree):
            if isinstance(node, ast.ClassDef):
                self.classes.append({
                    "name": node.name,
                    "file": file_path,
                    "line": node.lineno,
                    "end_line": node.end_lineno,
                })

            elif isinstance(
                node,
                (ast.FunctionDef, ast.AsyncFunctionDef),
            ):
                self.functions.append({
                    "name": node.name,
                    "file": file_path,
                    "line": node.lineno,
                    "end_line": node.end_lineno,
                    "is_async": isinstance(
                        node, ast.AsyncFunctionDef
                    ),
                    "is_method": self._is_method(node, tree),
                })

    @staticmethod
    def _is_method(function_node, tree):
        for node in ast.walk(tree):
            if isinstance(node, ast.ClassDef):
                if function_node in node.body:
                    return True

        return False

    def _resolve_module(self, module: str, file_path: str, level: int):
        """Resolve an imported module to a local Python file."""

        candidates = []

        if level > 0:
            current_parts = list(
                Path(file_path).with_suffix("").parent.parts
            )

            # Relative imports start from the current package.
            remove_count = level - 1

            if remove_count:
                current_parts = current_parts[:-remove_count]

            if module:
                current_parts.extend(module.split("."))

            candidates.append(".".join(current_parts))

        elif module:
            candidates.append(module)

        for candidate in candidates:
            if candidate in self.module_to_file:
                return self.module_to_file[candidate]

        return None

    def _extract_imports(self, tree, file_path):
        for node in ast.walk(tree):

            if isinstance(node, ast.Import):
                for alias in node.names:
                    module = alias.name

                    self.imports.append({
                        "file": file_path,
                        "module": module,
                        "names": [alias.asname or alias.name],
                        "level": 0,
                        "line": node.lineno,
                        "target_file": self._resolve_module(
                            module, file_path, 0
                        ),
                    })

            elif isinstance(node, ast.ImportFrom):
                module = node.module or ""

                target_file = self._resolve_module(
                    module, file_path, node.level
                )

                # Handle forms such as: from . import helpers
                if target_file is None:
                    for alias in node.names:
                        candidate_module = ".".join(
                            filter(None, [module, alias.name])
                        )

                        target_file = self._resolve_module(
                            candidate_module,
                            file_path,
                            node.level,
                        )

                        if target_file:
                            break

                self.imports.append({
                    "file": file_path,
                    "module": module,
                    "names": [
                        alias.name for alias in node.names
                    ],
                    "level": node.level,
                    "line": node.lineno,
                    "target_file": target_file,
                })

    def _extract_calls(self, tree, file_path):
        class_names = {
            node.name
            for node in ast.walk(tree)
            if isinstance(node, ast.ClassDef)
        }

        visitor = CallVisitor(file_path, class_names)
        visitor.visit(tree)

        self.calls.extend(visitor.calls)
