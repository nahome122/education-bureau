const resetUsers = async () => {
  throw new Error(
    'This destructive static-credential reset script is retired. Use secure initial setup or an authorized Administrator password reset.'
  );
};

if (require.main === module) {
  resetUsers().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { resetUsers };
