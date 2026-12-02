from auth import AuthService
from users import get_user


def main():
    auth = AuthService()
    user = get_user("demo")

    return user
