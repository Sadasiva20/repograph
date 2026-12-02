class AuthService:

    def authenticate(self, username, password):
        if self.validate_token(password):
            return get_user(username)

        return None

    def validate_token(self, token):
        return token == "valid"
