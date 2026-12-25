def allowed(op):
    return op in {"read", "write"}  # delete が欠落（コピーの同期ミス）
